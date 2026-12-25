// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/azzzooiho/workbench/internal/auth"
	"github.com/azzzooiho/workbench/internal/speech"
	"github.com/azzzooiho/workbench/internal/store"
)

type client struct {
	t       *testing.T
	h       http.Handler
	cookie  string
	updates *Updates
	from    string
	header  map[string]string
}

func start(t *testing.T) (*client, *store.Store) {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	tok := auth.SetupToken{Path: filepath.Join(dir, "setup-code")}
	code, err := tok.Ensure()
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Store: st, Setup: tok, Version: "1.2.3", Log: slog.New(slog.DiscardHandler),
		Speech: speech.New(st, "/nowhere", slog.New(slog.DiscardHandler)),
		Web:    fstest.MapFS{"index.html": {Data: []byte("<title>home</title>")}, "assets/a.js": {Data: []byte("1")}}}
	s.Updates = &Updates{Store: st, Version: s.Version, Dir: filepath.Join(dir, "helper"), Log: s.Log}
	c := &client{t: t, updates: s.Updates, h: s.Handler(), from: "192.168.1.5:1000"}
	c.want(403, "POST", "/api/setup", map[string]string{"code": "wrong", "password": "long enough 1"})
	c.want(400, "POST", "/api/setup", map[string]string{"code": code, "password": "short"})
	c.want(200, "POST", "/api/setup", map[string]string{"code": code, "password": "long enough 1"})
	if _, err := tok.Read(); err == nil {
		t.Fatal("the setup code still works")
	}
	return c, st
}

func (c *client) do(method, path string, body any) *httptest.ResponseRecorder {
	var r io.Reader
	switch b := body.(type) {
	case nil:
	case []byte:
		r = bytes.NewReader(b)
	default:
		j, _ := json.Marshal(b)
		r = bytes.NewReader(j)
	}
	req := httptest.NewRequest(method, path, r)
	req.RemoteAddr = c.from
	for k, v := range c.header {
		req.Header.Set(k, v)
	}
	if c.cookie != "" {
		req.Header.Set("Cookie", c.cookie)
	}
	w := httptest.NewRecorder()
	c.h.ServeHTTP(w, req)
	if v := w.Header().Get("Set-Cookie"); v != "" {
		c.cookie = strings.Split(v, ";")[0]
	}
	return w
}

func (c *client) want(status int, method, path string, body any) []byte {
	c.t.Helper()
	w := c.do(method, path, body)
	if w.Code != status {
		c.t.Fatalf("%s %s: %d %s, want %d", method, path, w.Code, w.Body, status)
	}
	return w.Body.Bytes()
}

func (c *client) id(method, path string, body any) int64 {
	c.t.Helper()
	var v struct{ ID int64 }
	if err := json.Unmarshal(c.want(200, method, path, body), &v); err != nil || v.ID == 0 {
		c.t.Fatal("no id", err)
	}
	return v.ID
}

func (c *client) project(path string) store.Project {
	c.t.Helper()
	var p store.Project
	if err := json.Unmarshal(c.want(200, "GET", path, nil), &p); err != nil {
		c.t.Fatal(err)
	}
	return p
}

// view is a triangle.
func view(lastIndex uint32) []byte {
	b := []byte("WBV1")
	b = binary.LittleEndian.AppendUint32(b, 3)
	b = binary.LittleEndian.AppendUint32(b, 3)
	b = append(b, make([]byte, 16+18+2)...)
	for _, i := range []uint32{0, 1, lastIndex} {
		b = binary.LittleEndian.AppendUint32(b, i)
	}
	return b
}

func (c *client) lamp() (store.Project, string) {
	c.t.Helper()
	p := "/api/projects/" + str(c.id("POST", "/api/projects", map[string]string{"name": "  Reading   lamp "}))
	f := c.id("POST", p+"/files/original?name=foot.stl", []byte("solid foot"))
	v := c.id("POST", p+"/files/view", view(2))
	c.want(200, "POST", p+"/parts", []map[string]any{{"name": "Foot", "quantity": 4, "printed": 1, "fitted": 1,
		"placements": []store.Matrix{{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1}},
		"versions":   []map[string]any{{"fileId": f, "viewId": v, "scale": 1, "size": []int{1, 2, 3}, "volume": 9}}}})
	return c.project(p), p
}

func str(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestOnlyAtHome(t *testing.T) {
	c, _ := start(t)
	for from, ok := range map[string]bool{
		"127.0.0.1:1": true, "10.0.0.4:1": true, "100.101.1.2:1": true, "[fd7a:115c:a1e0::1]:1": true, "[::ffff:192.168.1.4]:1": true,
		"8.8.8.8:1": false, "100.200.1.2:1": false, "[2001:db8::1]:1": false,
	} {
		c.from = from
		if w := c.do("GET", "/", nil); (w.Code == 200) != ok {
			t.Errorf("%s: %d", from, w.Code)
		}
	}
	c.from = "127.0.0.1:1"
	for _, h := range []map[string]string{{"X-Forwarded-For": "8.8.8.8"}, {"X-Forwarded-For": "192.168.1.2, 8.8.8.8"}, {"X-Forwarded-For": "junk"},
		{"X-Forwarded-For": "100.101.1.2", "Tailscale-Funnel-Request": "?1"}} {
		c.header = h
		c.want(403, "GET", "/", nil)
	}
	c.header = map[string]string{"X-Forwarded-For": "100.101.1.2"}
	c.want(200, "GET", "/", nil)
	c.from, c.header = "8.8.8.8:1", map[string]string{"X-Forwarded-For": "192.168.1.2"}
	c.want(403, "GET", "/", nil)
}

func TestSigningIn(t *testing.T) {
	c, _ := start(t)
	c.want(409, "POST", "/api/setup", map[string]string{"code": "x", "password": "long enough 2"})
	good := c.cookie
	c.header = map[string]string{"Sec-Fetch-Site": "cross-site"}
	c.want(403, "POST", "/api/projects", map[string]string{"name": "x"})
	c.header = nil
	c.want(200, "POST", "/api/password", map[string]string{"current": "long enough 1", "password": "long enough 2"})
	fresh := c.cookie
	c.cookie = good
	c.want(401, "GET", "/api/projects", nil)
	c.cookie = fresh
	c.want(200, "POST", "/api/logout", nil)
	c.cookie = fresh
	c.want(401, "GET", "/api/backup", nil)
	c.cookie = ""
	for range 5 {
		c.want(403, "POST", "/api/login", map[string]string{"password": "wrong"})
	}
	c.want(429, "POST", "/api/login", map[string]string{"password": "long enough 2"})
}

func TestEveryPrivateAddressNeedsAPassword(t *testing.T) {
	c, _ := start(t)
	_, p := c.lamp()
	c.cookie = ""
	for _, a := range []string{"GET /api/projects", "POST /api/projects", "POST /api/projects/import", "GET " + p, "PATCH " + p, "DELETE " + p,
		"GET " + p + "/download", "POST " + p + "/files/original", "POST " + p + "/parts", "PATCH /api/parts/1", "DELETE /api/parts/1",
		"POST /api/parts/1/versions", "GET /api/files/1", "GET /api/backup", "POST /api/logout", "POST /api/password",
		"POST " + p + "/notes", "GET /api/notes", "PATCH /api/notes/1", "DELETE /api/notes/1", "GET /api/speech", "POST /api/speech", "GET /api/words", "POST /api/words",
		"GET /api/update", "POST /api/update", "POST /api/update/check", "POST /api/update/options"} {
		m, path, _ := strings.Cut(a, " ")
		c.want(401, m, path, nil)
	}
}

func TestPartsAndVersions(t *testing.T) {
	c, st := start(t)
	pr, p := c.lamp()
	if pr.Name != "Reading lamp" || len(pr.Parts) != 1 || pr.Parts[0].Placements[0][13] != 6 {
		t.Fatalf("%+v", pr)
	}
	part := "/api/parts/" + str(pr.Parts[0].ID)
	c.want(200, "PATCH", part, map[string]any{"printed": 3, "hours": 1.5, "source": "typed"})
	c.want(400, "PATCH", part, map[string]any{"printed": 4}) // 4 printed + 1 fitted of 4
	c.want(400, "PATCH", part, map[string]any{"quantity": 0})
	c.want(400, "PATCH", part, map[string]any{"color": "red;}"})
	got := c.project(p).Parts[0]
	if got.Printed != 3 || got.Hours != 1.5 || len(got.Placements) != 1 {
		t.Fatalf("%+v", got)
	}
	c.want(400, "POST", p+"/files/view", view(3)) // points past the end
	f, v := c.id("POST", p+"/files/original?name=foot2.stl", []byte("solid better")), c.id("POST", p+"/files/view", view(2))
	c.want(200, "POST", part+"/versions", map[string]any{"version": map[string]any{"fileId": f, "viewId": v, "scale": 1}, "reprint": true})
	got = c.project(p).Parts[0]
	if len(got.Versions) != 2 || got.Versions[0].Number != 2 || got.Versions[1].FileName != "foot.stl" || got.Printed+got.Fitted != 0 {
		t.Fatalf("%+v", got)
	}
	// Another project's files cannot be used.
	other := c.id("POST", "/api/projects", map[string]string{"name": "Shelf"})
	c.want(400, "POST", "/api/projects/"+str(other)+"/parts", []map[string]any{{"name": "x", "quantity": 1, "versions": []map[string]any{{"fileId": f, "viewId": v, "scale": 1}}}})
	c.want(200, "DELETE", part, nil)
	if _, err := os.Stat(st.Path(f)); !os.IsNotExist(err) {
		t.Fatal("the deleted part's file is still there")
	}
}

func TestDownloadAndImport(t *testing.T) {
	c, _ := start(t)
	pr, p := c.lamp()
	c.want(200, "PATCH", p, map[string]any{"nextPart": pr.Parts[0].ID, "nextStep": "Wire the switch"})
	zip := c.want(200, "GET", p+"/download", nil)
	copied := c.project("/api/projects/" + str(c.id("POST", "/api/projects/import", zip)))
	a := copied.Parts[0]
	if copied.Name != "Reading lamp" || copied.NextStep != "Wire the switch" || copied.NextPart != a.ID || a.ID == pr.Parts[0].ID || a.Fitted != 1 || a.Placements[0] != pr.Parts[0].Placements[0] {
		t.Fatalf("%+v", copied)
	}
	if b := c.want(200, "GET", "/api/files/"+str(a.Versions[0].FileID), nil); string(b) != "solid foot" {
		t.Fatalf("original changed: %q", b)
	}
	c.want(400, "POST", "/api/projects/import", []byte("no zip"))
	c.want(400, "DELETE", p, map[string]string{"name": "reading"})
	c.want(200, "DELETE", p, map[string]string{"name": "Reading lamp"})
	c.want(404, "GET", p, nil)
}

func TestBackup(t *testing.T) {
	c, _ := start(t)
	_, p := c.lamp()
	b := c.want(200, "GET", "/api/backup", nil)
	file := filepath.Join(t.TempDir(), "b.zip")
	if err := os.WriteFile(file, b, 0o600); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	if n, err := store.Unpack(context.Background(), file, dir); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	got, err := st.Projects(context.Background())
	if err != nil || got[0].Name != "Reading lamp" || len(got[0].Parts) != 1 {
		t.Fatal(got, err)
	}
	if err := os.WriteFile(file, c.want(200, "GET", p+"/download", nil), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Unpack(context.Background(), file, t.TempDir()); err == nil {
		t.Fatal("a project was accepted as a backup")
	}
}

func TestPages(t *testing.T) {
	c, _ := start(t)
	if b := c.want(200, "GET", "/project/4", nil); !strings.Contains(string(b), "home") {
		t.Fatal(string(b))
	}
	c.want(404, "GET", "/assets/gone.js", nil)
	c.want(404, "GET", "/api/nothing", nil)
}

func TestEveryErrorIsExplained(t *testing.T) {
	b, err := os.ReadFile("../../web/src/locales/en/errors.json")
	if err != nil {
		t.Fatal(err)
	}
	var words map[string]string
	if err := json.Unmarshal(b, &words); err != nil {
		t.Fatal(err)
	}
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, f := range files {
		src, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range regexp.MustCompile(`problem\{\d+, "(\w+)"\}`).FindAllStringSubmatch(string(src), -1) {
			n++
			if words["e_"+m[1]] == "" {
				t.Errorf("no words for %q", m[1])
			}
		}
	}
	if n < 10 {
		t.Fatal("found too few codes", n)
	}
}
