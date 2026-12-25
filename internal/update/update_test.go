// SPDX-License-Identifier: AGPL-3.0-or-later

package update

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/blake2b"

	"github.com/azzzooiho/workbench/internal/release"
	"github.com/azzzooiho/workbench/internal/store"
)

// machine is a pretend Debian. Its packages hold only their version.
type machine struct {
	data      string
	installed string
	running   bool
	broken    map[string]bool // versions that do not start
	refuse    map[string]int  // versions that do not install, this often
	log       []string
}

func (m *machine) Installed(context.Context) (string, error) { return m.installed, nil }
func (m *machine) Install(ctx context.Context, deb string) error {
	b, err := os.ReadFile(deb) //nolint:gosec // a test file
	if err != nil {
		return err
	}
	v := string(b)
	m.log = append(m.log, "install "+v)
	if m.running {
		return errors.New("still running")
	}
	if m.refuse[v] > 0 {
		m.refuse[v]--
		return errors.New("dpkg says no")
	}
	m.installed = v
	return m.Start(ctx)
}
func (m *machine) Stop(context.Context) error { m.running = false; return nil }
func (m *machine) Start(context.Context) error {
	m.running = true
	// Every version writes in the database when it starts.
	return os.WriteFile(filepath.Join(m.data, store.DBName), []byte("used by "+m.installed), 0o600)
}
func (m *machine) Works(_ context.Context, v string) error {
	if !m.running || m.installed != v || m.broken[v] {
		return errors.New("no answer")
	}
	return nil
}
func (m *machine) Crashes(context.Context) int { return 0 }
func (m *machine) Log(context.Context) string  { return "its last words" }

type fixture struct {
	*Helper
	m     *machine
	files map[string][]byte
}

func setup(t *testing.T) *fixture {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	b64 := base64.StdEncoding.EncodeToString
	keys, err := release.ParsePublicKeys(b64(append([]byte("Edtestkey1"), pub...)))
	if err != nil {
		t.Fatal(err)
	}
	f := &fixture{files: map[string][]byte{}}
	for _, v := range []string{"1.0.0", "1.1.0", "1.2.0"} {
		sum := sha256.Sum256([]byte(v))
		sums := []byte(hex.EncodeToString(sum[:]) + "  workbench_" + v + "_amd64.deb\n")
		h := blake2b.Sum512(sums)
		sig := ed25519.Sign(priv, h[:])
		comment := "workbench " + v
		f.files["/v"+v+"/checksums.txt"] = sums
		f.files["/v"+v+"/checksums.txt.minisig"] = []byte("untrusted comment: x\n" + b64(append([]byte("EDtestkey1"), sig...)) + "\ntrusted comment: " + comment + "\n" +
			b64(ed25519.Sign(priv, append(append([]byte{}, sig...), comment...))) + "\n")
		f.files["/v"+v+"/workbench_"+v+"_amd64.deb"] = []byte(v)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if b, ok := f.files[r.URL.Path]; ok {
			_, _ = w.Write(b)
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(srv.Close)
	data := t.TempDir()
	f.m = &machine{data: data, installed: "1.0.0", running: true, broken: map[string]bool{}, refuse: map[string]int{}}
	if err := os.WriteFile(filepath.Join(data, store.DBName), []byte("my projects"), 0o600); err != nil {
		t.Fatal(err)
	}
	f.Helper = &Helper{Dir: filepath.Join(t.TempDir(), "u"), Data: data, Sys: f.m, Log: slog.New(slog.DiscardHandler),
		Source: &release.Source{Files: srv.URL, Keys: keys, HTTP: srv.Client()}, Patience: 30 * time.Millisecond, Settle: 5 * time.Millisecond, Every: time.Millisecond}
	return f
}

func (f *fixture) go1(t *testing.T, v string) State {
	t.Helper()
	if v != "" {
		if err := Ask(f.Data, v); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.Run(t.Context()); err != nil {
		t.Fatal(err)
	}
	if Asked(f.Data) {
		t.Fatal("the request is still there")
	}
	s, err := ReadState(f.Dir)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func (f *fixture) db(t *testing.T) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(f.Data, store.DBName))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestUpdate(t *testing.T) {
	f := setup(t)
	if s := f.go1(t, "1.1.0"); s.Phase != Done || s.From != "1.0.0" || f.m.installed != "1.1.0" || !f.m.running {
		t.Fatalf("%+v %+v", s, f.m)
	}
	if left, _ := os.ReadDir(f.file("")); len(left) != 0 {
		t.Fatal("left behind:", left)
	}
	if s := f.go1(t, ""); s.Phase != Done || len(f.m.log) != 1 {
		t.Fatal("it ran again by itself")
	}
}

func TestGoesBack(t *testing.T) {
	for name, prepare := range map[string]func(*fixture){
		"it does not start":                func(f *fixture) { f.m.broken["1.1.0"] = true },
		"it does not install":              func(f *fixture) { f.m.refuse["1.1.0"] = 1 },
		"going back works the second time": func(f *fixture) { f.m.broken["1.1.0"] = true; f.m.refuse["1.0.0"] = 1 },
	} {
		f := setup(t)
		prepare(f)
		s := f.go1(t, "1.1.0")
		if s.Phase != WentBack || f.m.installed != "1.0.0" || !f.m.running || f.db(t) != "used by 1.0.0" {
			t.Errorf("%s: %+v %+v", name, s, f.m)
		}
	}
	f := setup(t)
	f.m.broken["1.1.0"], f.m.refuse["1.0.0"] = true, 9
	if s := f.go1(t, "1.1.0"); s.Phase != Failed || s.Problem != "stuck" {
		t.Errorf("%+v", s)
	}
	if b, err := os.ReadFile(f.file(store.DBName)); err != nil || string(b) != "my projects" {
		t.Error("the copy of the data must stay for a repair", err)
	}
}

func TestNothingChanges(t *testing.T) {
	for problem, prepare := range map[string]func(*fixture) string{
		"not_newer": func(f *fixture) string { f.m.installed = "1.2.0"; return "1.1.0" },
		"download":  func(*fixture) string { return "1.9.0" },
		"unsigned":  func(f *fixture) string { delete(f.files, "/v1.1.0/checksums.txt.minisig"); return "1.1.0" },
		"changed": func(f *fixture) string {
			f.files["/v1.1.0/workbench_1.1.0_amd64.deb"] = []byte("1.2.0")
			return "1.1.0"
		},
		"no_way_back": func(f *fixture) string { f.m.installed = "0.9.0"; return "1.1.0" },
	} {
		f := setup(t)
		s := f.go1(t, prepare(f))
		if s.Phase != Failed || s.Problem != problem || len(f.m.log) != 0 || !f.m.running || f.db(t) != "my projects" {
			t.Errorf("%s: %+v %+v", problem, s, f.m)
		}
	}
}

func TestPowerCut(t *testing.T) {
	f := setup(t)
	f.m.broken["1.1.0"], f.m.refuse["1.0.0"] = true, 9
	f.go1(t, "1.1.0") // leaves the packages and the copy
	f.m.refuse, f.m.running = nil, false
	if err := f.save(State{Phase: Installing, From: "1.0.0", To: "1.1.0", Started: 1}); err != nil {
		t.Fatal(err)
	}
	if s := f.go1(t, ""); s.Phase != WentBack || s.Problem != "interrupted" || f.m.installed != "1.0.0" || !f.m.running {
		t.Fatalf("%+v %+v", s, f.m)
	}
}

// The web part could be taken over; it must not get more than an update.
func TestBadRequests(t *testing.T) {
	secret := filepath.Join(t.TempDir(), "secret")
	if err := os.WriteFile(secret, []byte("1.1.0"), 0o600); err != nil {
		t.Fatal(err)
	}
	for name, put := range map[string]func(string) error{
		"a path":     func(p string) error { return os.WriteFile(p, []byte("../../x"), 0o600) },
		"a command":  func(p string) error { return os.WriteFile(p, []byte("1.1.0; reboot"), 0o600) },
		"much text":  func(p string) error { return os.WriteFile(p, []byte(strings.Repeat("1", 1e6)), 0o600) },
		"a link":     func(p string) error { return os.Symlink(secret, p) },
		"a folder":   func(p string) error { return os.Mkdir(p, 0o700) },
		"an old one": func(p string) error { return os.WriteFile(p, []byte("0.0.1"), 0o600) },
	} {
		f := setup(t)
		if err := put(filepath.Join(f.Data, Request)); err != nil {
			t.Fatal(err)
		}
		_ = f.Run(t.Context())
		if len(f.m.log) != 0 || Asked(f.Data) {
			t.Errorf("%s: %v", name, f.m.log)
		}
	}
	// Nor may it make the helper write through a link.
	f := setup(t)
	db := filepath.Join(f.Data, store.DBName)
	if err := errors.Join(os.Remove(db), os.Symlink(secret, db)); err != nil {
		t.Fatal(err)
	}
	if s := f.go1(t, "1.1.0"); s.Problem != "copy" || len(f.m.log) != 0 {
		t.Errorf("followed a link: %+v", s)
	}
	if err := Ask(f.Data, "x"); err == nil {
		t.Error("asked for nonsense")
	}
}
