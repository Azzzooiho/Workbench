// SPDX-License-Identifier: AGPL-3.0-or-later

package release

import (
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func file(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(name) //nolint:gosec // test data
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestKeysAreTheSameEverywhere(t *testing.T) {
	if signingPub != file(t, "../../packaging/signing.pub") {
		t.Fatal("internal/release/signing.pub and packaging/signing.pub differ")
	}
	var keys []string
	for l := range strings.Lines(signingPub) {
		if l = strings.TrimSpace(l); l != "" && !strings.HasPrefix(l, "untrusted") {
			keys = append(keys, l)
		}
	}
	if !strings.Contains(file(t, "../../packaging/install.sh"), `SIGNING_KEYS="`+strings.Join(keys, " ")+`"`) {
		t.Fatal("packaging/install.sh has other keys")
	}
}

func TestNewer(t *testing.T) {
	order := []string{"0.1.0", "0.2.0-beta.1", "0.2.0-beta.2", "0.2.0-beta.10", "0.2.0-rc", "0.2.0", "0.10.0", "1.0.0"}
	for i, a := range order {
		for j, b := range order {
			if Newer(a, b) != (i > j) {
				t.Errorf("Newer(%s, %s)", a, b)
			}
		}
	}
	for _, bad := range []string{"", "dev", "1.0", "1.0.0/..", "v1.0.0", "1.0.0-", "01.0.0", "1.0.0 ", "1.0.0-a;b"} {
		if Valid(bad) || Newer(bad, "0.0.1") {
			t.Errorf("%q is accepted", bad)
		}
	}
}

// The files in testdata are those of the real version 0.1.0.
func TestDownload(t *testing.T) {
	sums, sig := file(t, "testdata/checksums.txt"), file(t, "testdata/checksums.txt.minisig")
	files := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if f, ok := files[r.URL.Path]; ok {
			_, _ = w.Write([]byte(f))
			return
		}
		http.NotFound(w, r)
	}))
	defer srv.Close()
	keys, err := ParsePublicKeys(signingPub)
	if err != nil {
		t.Fatal(err)
	}
	s := &Source{Files: srv.URL, Keys: keys, HTTP: srv.Client()}
	to := filepath.Join(t.TempDir(), "x.deb")
	for name, c := range map[string]struct {
		version, sums, sig string
		want               error
	}{
		"right signature, other package": {"0.1.0", sums, sig, ErrChanged},
		"no signature":                   {"0.1.0", sums, "", ErrUnsigned},
		"changed list":                   {"0.1.0", strings.Replace(sums, sums[:1], "x", 1), sig, ErrUnsigned},
		"old release under a new number": {"9.0.0", strings.ReplaceAll(sums, "0.1.0", "9.0.0"), sig, ErrUnsigned},
		"old list under a new number":    {"9.0.0", sums, sig, ErrUnsigned},
		"changed comment":                {"9.0.0", sums, strings.Replace(sig, "workbench 0.1.0", "workbench 9.0.0", 1), ErrUnsigned},
	} {
		base := "/v" + c.version + "/"
		files = map[string]string{base + sumsFile: c.sums, base + "workbench_" + c.version + "_amd64.deb": "not the real package"}
		if c.sig != "" {
			files[base+sumsFile+".minisig"] = c.sig
		}
		if err := s.Download(t.Context(), c.version, to); !errors.Is(err, c.want) {
			t.Errorf("%s: %v", name, err)
		}
		if _, err := os.Stat(to); err == nil {
			t.Fatalf("%s: the refused file was kept", name)
		}
	}
	if comment, err := append(Keys{{}}, keys...).Verify([]byte(sums), []byte(sig)); err != nil || comment != "workbench 0.1.0" {
		t.Fatal("the second key does not count:", err)
	}
	if _, err := (Keys{}).Verify([]byte(sums), []byte(sig)); err == nil && len(bytes.TrimSpace([]byte(sig))) > 0 {
		t.Fatal("accepted without a key")
	}
}

func TestReleases(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`[{"tag_name":"v0.3.0-beta.1","prerelease":true,"body":"b","published_at":"2027-01-02T03:04:05Z"},
			{"tag_name":"v0.4.0","draft":true},{"tag_name":"nonsense"},{"tag_name":"v0.2.0","body":"- Notes"}]`))
	}))
	defer srv.Close()
	l, err := (&Source{List: srv.URL, HTTP: srv.Client()}).Releases(t.Context())
	if err != nil || len(l) != 2 || !l[0].Test || l[0].Date != "2027-01-02" || l[1] != (Release{Version: "0.2.0", Notes: "- Notes"}) {
		t.Fatal(l, err)
	}
}
