// SPDX-License-Identifier: AGPL-3.0-or-later

// Package release knows what a Workbench release looks like, and checks that
// one is genuine. The pages and the update helper use the same rules.
package release

import (
	"cmp"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const (
	repo       = "azzzooiho/workbench"
	sumsFile   = "checksums.txt"
	maxPackage = 512 << 20
	maxSmall   = 1 << 20
)

// The same keys as in packaging/signing.pub; a test compares them. The first
// one signs releases now. A second one is there while the key is replaced.
//
//go:embed signing.pub
var signingPub string

// testKey replaces the key in packages made for the update test
// (test/update). It is empty in every real build.
var testKey string

// Problems that the pages explain.
var (
	ErrUnsigned = errors.New("the release is not signed by the project")
	errMissing  = errors.New("not found")
	ErrChanged  = errors.New("the download is damaged or was changed")
)

var versionRE = regexp.MustCompile(`^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})(-[0-9A-Za-z]{1,16}(\.[0-9A-Za-z]{1,16}){0,3})?$`)

// Valid reports whether v is X.Y.Z or X.Y.Z-test, with nothing that could
// change the meaning of a path or a command.
func Valid(v string) bool { return versionRE.MatchString(v) }

// Newer reports whether a is a later version than b. A test version comes
// before the version it is a test of.
func Newer(a, b string) bool {
	if !Valid(a) || !Valid(b) {
		return false
	}
	an, at, _ := strings.Cut(a, "-")
	bn, bt, _ := strings.Cut(b, "-")
	if c := compare(an, bn); c != 0 {
		return c > 0
	}
	if at == "" || bt == "" {
		return at == "" && bt != ""
	}
	return compare(at, bt) > 0
}

func compare(a, b string) int {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := range min(len(x), len(y)) {
		n, errN := strconv.Atoi(x[i])
		m, errM := strconv.Atoi(y[i])
		c := strings.Compare(x[i], y[i])
		switch {
		case errN == nil && errM == nil:
			c = cmp.Compare(n, m)
		case errN == nil:
			c = -1
		case errM == nil:
			c = 1
		}
		if c != 0 {
			return c
		}
	}
	return cmp.Compare(len(x), len(y))
}

// Source is where releases come from.
type Source struct {
	List  string // address of the list of releases
	Files string // address before /vX.Y.Z/FILE
	Keys  Keys
	HTTP  *http.Client
}

// GitHub is the project's own releases. Only a package made for the update
// test can look elsewhere, and it does not trust the project's key.
func GitHub() (*Source, error) {
	s := &Source{List: "https://api.github.com/repos/" + repo + "/releases?per_page=30", Files: "https://github.com/" + repo + "/releases/download",
		HTTP: &http.Client{Timeout: 15 * time.Minute}}
	keys := signingPub
	if testKey != "" {
		keys = testKey
		if at := os.Getenv("WORKBENCH_TEST_RELEASES"); at != "" {
			s.List, s.Files = at+"/list.json", at
		}
	}
	var err error
	s.Keys, err = ParsePublicKeys(keys)
	return s, err
}

// Release is one published version.
type Release struct {
	Version string `json:"version"`
	Notes   string `json:"notes"`
	Date    string `json:"date"` // such as 2026-12-25
	Test    bool   `json:"test"`
}

func (s *Source) get(ctx context.Context, url string, max int64, w io.Writer) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "workbench")
	res, err := s.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusNotFound {
		return fmt.Errorf("%s: %w", req.URL.Path, errMissing)
	}
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered %s", req.URL.Host, res.Status)
	}
	n, err := io.Copy(w, io.LimitReader(res.Body, max+1))
	if err == nil && n > max {
		err = errors.New("the answer is too large")
	}
	return err
}

// Releases lists the published versions.
func (s *Source) Releases(ctx context.Context) ([]Release, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	var b strings.Builder
	if err := s.get(ctx, s.List, 4*maxSmall, &b); err != nil {
		return nil, err
	}
	var in []struct {
		Tag        string `json:"tag_name"`
		Body       string
		Draft      bool
		Prerelease bool
		Published  string `json:"published_at"`
	}
	if err := json.Unmarshal([]byte(b.String()), &in); err != nil {
		return nil, err
	}
	out := []Release{}
	for _, r := range in {
		v := strings.TrimPrefix(r.Tag, "v")
		if !r.Draft && Valid(v) {
			out = append(out, Release{Version: v, Notes: r.Body, Date: r.Published[:min(10, len(r.Published))], Test: r.Prerelease || strings.Contains(v, "-")})
		}
	}
	return out, nil
}

// Download stores the package of version v as file, after checking that the
// project signed it for exactly this version.
func (s *Source) Download(ctx context.Context, v, file string) error {
	if !Valid(v) {
		return errors.New("not a version")
	}
	base, name := s.Files+"/v"+v+"/", "workbench_"+v+"_amd64.deb"
	var sums, sig strings.Builder
	if err := s.get(ctx, base+sumsFile, maxSmall, &sums); err != nil {
		return err
	}
	if err := s.get(ctx, base+sumsFile+".minisig", maxSmall, &sig); err != nil {
		if errors.Is(err, errMissing) {
			err = fmt.Errorf("%w: %w", ErrUnsigned, err)
		}
		return err // or the connection was lost
	}
	comment, err := s.Keys.Verify([]byte(sums.String()), []byte(sig.String()))
	if err != nil {
		return fmt.Errorf("%w: %w", ErrUnsigned, err)
	}
	if comment != "workbench "+v {
		return fmt.Errorf("%w: the signature is for %q", ErrUnsigned, comment)
	}
	want := ""
	for line := range strings.Lines(sums.String()) {
		if f := strings.Fields(line); len(f) == 2 && f[1] == name {
			want = f[0]
		}
	}
	f, err := os.OpenFile(file, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600) //nolint:gosec // the helper's own folder
	if err != nil {
		return err
	}
	h := sha256.New()
	err = s.get(ctx, base+name, maxPackage, io.MultiWriter(f, h))
	if err = errors.Join(err, f.Sync(), f.Close()); err == nil && hex.EncodeToString(h.Sum(nil)) != want {
		err = ErrChanged
	}
	if err != nil {
		_ = os.Remove(file)
	}
	return err
}
