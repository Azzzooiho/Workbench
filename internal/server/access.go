// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"crypto/rand"
	"crypto/sha256"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/azzzooiho/workbench/internal/auth"
)

const (
	cookieName  = "wb_session"
	sessionIdle = 60 * 24 * time.Hour
)

// Tailscale's addresses, and private networks that netip does not list.
var tailnet = netip.MustParsePrefix("100.64.0.0/10")

func atHome(a netip.Addr) bool {
	a = a.Unmap().WithZone("")
	return a.IsLoopback() || a.IsPrivate() || a.IsLinkLocalUnicast() || tailnet.Contains(a)
}

// sameNetwork reports whether a is on a network this machine is part of.
// At home, IPv6 devices often use public-looking addresses.
func sameNetwork(a netip.Addr) bool {
	a = a.Unmap().WithZone("")
	if !a.Is6() {
		return false
	}
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return false
	}
	for _, n := range addrs {
		p, err := netip.ParsePrefix(n.String())
		if err == nil && p.Addr().Is6() && p.Bits() >= 48 && p.Bits() < 128 && p.Masked().Contains(a) {
			return true
		}
	}
	return false
}

func remote(r *http.Request) (netip.Addr, bool) {
	ap, err := netip.ParseAddrPort(r.RemoteAddr)
	return ap.Addr().Unmap(), err == nil
}

// visitor is the address behind a request. Only a program on this machine
// (Tailscale) may say that it passes someone else's request on.
func visitor(r *http.Request) (netip.Addr, bool) {
	a, ok := remote(r)
	if !ok || !a.IsLoopback() {
		return a, ok
	}
	fwd := r.Header.Values("X-Forwarded-For")
	if len(fwd) == 0 {
		return a, true
	}
	list := strings.Split(fwd[len(fwd)-1], ",")
	b, err := netip.ParseAddr(strings.TrimSpace(list[len(list)-1]))
	return b.Unmap(), err == nil
}

// privateOnly refuses everyone who is not at home or on Tailscale, even when
// a router forwards the port or Tailscale Funnel is turned on by mistake.
func privateOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		a, ok := visitor(r)
		if !ok || r.Header.Get("Tailscale-Funnel-Request") != "" || !atHome(a) && !sameNetwork(a) {
			http.Error(w, "Workbench only answers at home and over Tailscale.", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func secure(r *http.Request) bool {
	a, ok := remote(r)
	return r.TLS != nil || ok && a.IsLoopback() && r.Header.Get("X-Forwarded-Proto") == "https"
}

func hash(token string) []byte { h := sha256.Sum256([]byte(token)); return h[:] }

func (s *Server) signedIn(r *http.Request) bool {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return false
	}
	now := time.Now()
	var seen int64
	h := hash(c.Value)
	if s.Store.DB.QueryRowContext(r.Context(), "SELECT seen_at FROM sessions WHERE hash=? AND seen_at>?", h, now.Add(-sessionIdle).Unix()).Scan(&seen) != nil {
		return false
	}
	if now.Unix()-seen > 3600 {
		_, _ = s.Store.DB.ExecContext(r.Context(), "UPDATE sessions SET seen_at=? WHERE hash=?", now.Unix(), h)
	}
	return true
}

func (s *Server) startSession(w http.ResponseWriter, r *http.Request) error {
	token := rand.Text() + rand.Text()
	now := time.Now()
	if _, err := s.Store.DB.ExecContext(r.Context(), "DELETE FROM sessions WHERE seen_at<?", now.Add(-sessionIdle).Unix()); err != nil {
		return err
	}
	if _, err := s.Store.DB.ExecContext(r.Context(), "INSERT INTO sessions VALUES (?,?,?)", hash(token), now.Unix(), now.Unix()); err != nil {
		return err
	}
	http.SetCookie(w, cookie(r, token, int(365*24*time.Hour/time.Second)))
	return nil
}

func cookie(r *http.Request, v string, age int) *http.Cookie {
	return &http.Cookie{ //nolint:gosec // Secure whenever the browser uses HTTPS; plain HTTP at home must work
		Name: cookieName, Value: v, Path: "/", HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode, MaxAge: age}
}

func (s *Server) state(_ http.ResponseWriter, r *http.Request) (any, error) {
	pw, err := s.Store.Setting(r.Context(), "password")
	in := pw != "" && s.signedIn(r)
	out := map[string]any{"setup": pw == "", "signedIn": in}
	if in {
		u, err := s.Updates.view(r.Context())
		out["newVersion"] = err == nil && u.Latest != ""
	}
	return out, err
}

// allow slows down guessing.
func (s *Server) allow(r *http.Request) error {
	a, _ := visitor(r)
	if ok, _ := s.limiter.Allow(a.String(), "owner"); !ok {
		return problem{429, "too_many"}
	}
	return nil
}

func (s *Server) setup(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Code, Password string }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	if pw, err := s.Store.Setting(r.Context(), "password"); err != nil || pw != "" {
		return nil, orErr(err, problem{409, "already_set_up"})
	}
	if err := s.allow(r); err != nil {
		return nil, err
	}
	if !s.Setup.Check(in.Code) {
		s.limiter.Failure("owner")
		return nil, problem{403, "wrong_code"}
	}
	if err := s.setPassword(r, in.Password); err != nil {
		return nil, err
	}
	s.limiter.Success("owner")
	if err := s.Setup.Remove(); err != nil {
		return nil, err
	}
	return done, s.startSession(w, r)
}

func orErr(err, or error) error {
	if err != nil {
		return err
	}
	return or
}

func (s *Server) setPassword(r *http.Request, pw string) error {
	if auth.ValidatePassword(pw) != nil {
		return problem{400, "weak_password"}
	}
	h, err := s.hasher.Hash(r.Context(), pw)
	if err != nil {
		return err
	}
	return s.Store.SetSetting(r.Context(), "password", h)
}

func (s *Server) checkPassword(r *http.Request, pw string) error {
	if err := s.allow(r); err != nil {
		return err
	}
	h, err := s.Store.Setting(r.Context(), "password")
	if err != nil {
		return err
	}
	if h == "" {
		return problem{409, "not_set_up"}
	}
	if _, err := s.hasher.Verify(r.Context(), pw, h); err != nil {
		s.limiter.Failure("owner")
		return problem{403, "wrong_password"}
	}
	s.limiter.Success("owner")
	return nil
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Password string }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	if err := s.checkPassword(r, in.Password); err != nil {
		return nil, err
	}
	return done, s.startSession(w, r)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) (any, error) {
	if c, err := r.Cookie(cookieName); err == nil {
		if _, err := s.Store.DB.ExecContext(r.Context(), "DELETE FROM sessions WHERE hash=?", hash(c.Value)); err != nil {
			return nil, err
		}
	}
	http.SetCookie(w, cookie(r, "", -1))
	return done, nil
}

// password changes the password and signs every other device out.
func (s *Server) password(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Current, Password string }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	if err := s.checkPassword(r, in.Current); err != nil {
		return nil, err
	}
	if err := s.setPassword(r, in.Password); err != nil {
		return nil, err
	}
	if _, err := s.Store.DB.ExecContext(r.Context(), "DELETE FROM sessions"); err != nil {
		return nil, err
	}
	return done, s.startSession(w, r)
}
