// SPDX-License-Identifier: AGPL-3.0-or-later

// Package server is Workbench's web server.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"path"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/azzzooiho/workbench/internal/auth"
	"github.com/azzzooiho/workbench/internal/speech"
	"github.com/azzzooiho/workbench/internal/store"
)

// Server answers requests.
type Server struct {
	Store   *store.Store
	Setup   auth.SetupToken
	Web     fs.FS
	Version string
	Log     *slog.Logger
	Speech  *speech.Engine
	Updates *Updates

	hasher  *auth.Hasher
	limiter *auth.LoginLimiter
}

// problem is an error the pages know how to explain (web/src/locales/en/errors.json).
type problem struct {
	status int
	code   string
}

func (p problem) Error() string { return p.code }

var (
	errSignIn   = problem{401, "signed_out"}
	errInvalid  = problem{400, "invalid"}
	errNotFound = problem{404, "not_found"}
)

type handler func(w http.ResponseWriter, r *http.Request) (any, error)

// Handler returns the whole site.
func (s *Server) Handler() http.Handler {
	s.hasher = auth.NewHasher(auth.DefaultParams, 1)
	s.limiter = auth.NewLoginLimiter()
	mux := http.NewServeMux()
	open := func(pattern string, h handler) { mux.HandleFunc(pattern, s.wrap(h)) }
	private := func(pattern string, h handler) {
		open(pattern, func(w http.ResponseWriter, r *http.Request) (any, error) {
			if !s.signedIn(r) {
				return nil, errSignIn
			}
			return h(w, r)
		})
	}
	open("GET /api/state", s.state)
	open("POST /api/setup", s.setup)
	open("POST /api/login", s.login)
	private("POST /api/logout", s.logout)
	private("POST /api/password", s.password)

	private("GET /api/projects", func(_ http.ResponseWriter, r *http.Request) (any, error) { return s.Store.Projects(r.Context()) })
	private("POST /api/projects", s.createProject)
	private("POST /api/projects/import", s.importProject)
	private("GET /api/projects/{id}", func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return s.Store.Project(r.Context(), id(r))
	})
	private("PATCH /api/projects/{id}", s.updateProject)
	private("DELETE /api/projects/{id}", s.deleteProject)
	private("GET /api/projects/{id}/download", s.downloadProject)
	private("POST /api/projects/{id}/files/{kind}", s.upload)
	private("POST /api/projects/{id}/parts", s.addParts)
	private("PATCH /api/parts/{id}", s.updatePart)
	private("DELETE /api/parts/{id}", func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return done, s.Store.DeletePart(r.Context(), id(r))
	})
	private("POST /api/parts/{id}/versions", s.addVersion)
	private("POST /api/projects/{id}/notes", s.addNote)
	private("GET /api/notes", s.notes)
	private("PATCH /api/notes/{id}", s.updateNote)
	private("DELETE /api/notes/{id}", func(_ http.ResponseWriter, r *http.Request) (any, error) {
		return done, s.Store.DeleteNote(r.Context(), id(r))
	})
	private("GET /api/speech", func(_ http.ResponseWriter, r *http.Request) (any, error) { return s.Speech.Status(r.Context()) })
	private("POST /api/speech", s.turnSpeech)
	private("GET /api/words", func(_ http.ResponseWriter, r *http.Request) (any, error) { return s.Store.Words(r.Context()) })
	private("POST /api/words", s.setWord)
	private("GET /api/update", s.update)
	private("POST /api/update", s.startUpdate)
	private("POST /api/update/check", s.checkUpdate)
	private("POST /api/update/options", s.updateOptions)
	open("GET /api/health", s.health)
	private("GET /api/files/{id}", s.file)
	private("GET /api/backup", s.backup)
	open("/api/", func(http.ResponseWriter, *http.Request) (any, error) { return nil, errNotFound })
	mux.HandleFunc("/", s.page)
	return privateOnly(headers(http.NewCrossOriginProtection().Handler(mux)))
}

// Sweep does the regular tidying until ctx ends.
func (s *Server) Sweep(ctx context.Context) {
	for {
		if err := s.Store.Clean(ctx); err != nil && ctx.Err() == nil {
			s.Log.Warn("tidying failed", "error", err)
		}
		if s.limiter != nil {
			s.limiter.Sweep()
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(6 * time.Hour):
		}
	}
}

func (s *Server) wrap(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		v, err := h(w, r)
		if err != nil {
			p := explain(err)
			if p.status == 500 && r.Context().Err() == nil {
				s.Log.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
			}
			writeJSON(w, p.status, map[string]string{"code": p.code, "detail": detail(p, err)})
			return
		}
		if v != nil {
			writeJSON(w, 200, v)
		}
	}
}

func explain(err error) problem {
	var p problem
	var big *http.MaxBytesError
	switch {
	case errors.As(err, &p):
		return p
	case errors.Is(err, store.ErrNotFound):
		return errNotFound
	case errors.Is(err, store.ErrInvalid):
		return errInvalid
	case errors.Is(err, store.ErrNotOurs):
		return problem{400, "not_a_project"}
	case errors.Is(err, store.ErrTooLarge), errors.As(err, &big):
		return problem{413, "too_large"}
	case errors.Is(err, syscall.ENOSPC):
		return problem{507, "disk_full"}
	}
	return problem{500, "server"}
}

func detail(p problem, err error) string {
	if p.status < 500 {
		return ""
	}
	return err.Error()
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// done is the answer when there is nothing to say.
var done = struct{}{}

func read(w http.ResponseWriter, r *http.Request, v any) error {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20))
	d.DisallowUnknownFields()
	err := d.Decode(v)
	var big *http.MaxBytesError
	if err != nil && !errors.As(err, &big) {
		return errInvalid
	}
	return err
}

func id(r *http.Request) int64 {
	n, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		return 0
	}
	return n
}

const csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; " +
	"connect-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'"

// stepWorker is for the one file that reads STEP models: its library makes
// small functions while it runs. It is a worker, so it cannot touch the page,
// and it may load nothing but Workbench's own files.
const stepWorker = "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'" //nolint:gosec // not a password

func headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(self), geolocation=(), payment=()")
		next.ServeHTTP(w, r)
	})
}

// page serves the built site; addresses of pages inside it get index.html.
func (s *Server) page(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	st, err := fs.Stat(s.Web, name)
	if name == "" || err != nil || st.IsDir() {
		if strings.HasPrefix(name, "assets/") {
			http.NotFound(w, r)
			return
		}
		name = "index.html"
	}
	if strings.HasPrefix(name, "assets/step.worker-") {
		w.Header().Set("Content-Security-Policy", stepWorker)
	}
	if strings.HasPrefix(name, "assets/") {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	if strings.HasSuffix(name, ".webmanifest") {
		w.Header().Set("Content-Type", "application/manifest+json")
	}
	f, err := s.Web.Open(name)
	if err != nil {
		http.Error(w, "The pages are missing from this build of Workbench. Install it again.", http.StatusInternalServerError)
		return
	}
	defer func() { _ = f.Close() }()
	http.ServeContent(w, r, name, time.Time{}, f.(io.ReadSeeker))
}
