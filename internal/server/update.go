// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"context"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/azzzooiho/workbench/internal/release"
	"github.com/azzzooiho/workbench/internal/store"
	"github.com/azzzooiho/workbench/internal/update"
)

// Updates knows which versions there are. Installing one is the helper's job.
type Updates struct {
	Store   *store.Store
	Source  *release.Source
	Version string
	Dir     string // the helper's folder
	Log     *slog.Logger

	mu      sync.Mutex
	list    []release.Release
	checked time.Time
	failed  string
}

// Settings; both are off until the owner wants them.
const (
	autoSetting = "update_auto"
	testSetting = "update_test"
	nightHour   = 4
)

type updateView struct {
	Current   string            `json:"current"`
	Latest    string            `json:"latest"` // empty when there is nothing newer
	News      []release.Release `json:"news"`   // the newer versions, or else this one
	Checked   int64             `json:"checked"`
	Failed    string            `json:"failed"` // why the last check did not work
	CanUpdate bool              `json:"canUpdate"`
	Auto      bool              `json:"auto"`
	Test      bool              `json:"test"`
	Asked     bool              `json:"asked"` // the helper has not started yet
	Last      update.State      `json:"last"`
}

func (u *Updates) on(ctx context.Context, key string) bool {
	v, err := u.Store.Setting(ctx, key)
	return err == nil && v == "on"
}

func (u *Updates) check(ctx context.Context) error {
	list, err := u.Source.Releases(ctx)
	u.mu.Lock()
	defer u.mu.Unlock()
	u.checked = time.Now()
	u.failed = ""
	if err != nil {
		u.failed = err.Error()
		return err
	}
	u.list = list
	return nil
}

func (u *Updates) view(ctx context.Context) (updateView, error) {
	v := updateView{Current: u.Version, News: []release.Release{}, Auto: u.on(ctx, autoSetting), Test: u.on(ctx, testSetting), Asked: update.Asked(u.Store.Dir),
		CanUpdate: release.Valid(u.Version)} // others were not installed as a package
	u.mu.Lock()
	defer u.mu.Unlock()
	v.Failed = u.failed
	if !u.checked.IsZero() {
		v.Checked = u.checked.Unix()
	}
	var this []release.Release
	for _, r := range u.list {
		switch {
		case r.Version == u.Version:
			this = append(this, r)
		case release.Newer(r.Version, u.Version) && (v.Test || !r.Test):
			v.News = append(v.News, r)
			if v.Latest == "" || release.Newer(r.Version, v.Latest) {
				v.Latest = r.Version
			}
		}
	}
	if v.Latest == "" {
		v.News = append(v.News, this...)
	}
	var err error
	v.Last, err = update.ReadState(u.Dir)
	return v, err
}

// Run looks for a new version now and then, and installs it at night if the
// owner wants that.
func (u *Updates) Run(ctx context.Context) {
	wait := 10 * time.Second
	tried := ""
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		wait = 20 * time.Minute
		u.mu.Lock()
		old := time.Since(u.checked) > 24*time.Hour
		u.mu.Unlock()
		night := time.Now().Hour() == nightHour && u.on(ctx, autoSetting)
		if !old && !night {
			continue
		}
		if err := u.check(ctx); err != nil {
			u.Log.Info("could not look for a new version", "error", err)
			continue
		}
		v, err := u.view(ctx)
		// A version that did not work is not tried again by itself.
		if err == nil && night && v.CanUpdate && v.Latest != "" && v.Latest != tried && v.Latest != v.Last.To && !v.Last.Active() {
			tried = v.Latest
			if err := update.Ask(u.Store.Dir, v.Latest); err != nil {
				u.Log.Warn("the nightly update could not start", "error", err)
			}
		}
	}
}

func (s *Server) update(_ http.ResponseWriter, r *http.Request) (any, error) {
	return s.Updates.view(r.Context())
}

func (s *Server) checkUpdate(_ http.ResponseWriter, r *http.Request) (any, error) {
	_ = s.Updates.check(r.Context()) // the view says what went wrong
	return s.Updates.view(r.Context())
}

func (s *Server) updateOptions(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Auto, Test *bool }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	for key, v := range map[string]*bool{autoSetting: in.Auto, testSetting: in.Test} {
		if v == nil {
			continue
		}
		word := "off"
		if *v {
			word = "on"
		}
		if err := s.Store.SetSetting(r.Context(), key, word); err != nil {
			return nil, err
		}
	}
	return s.Updates.view(r.Context())
}

func (s *Server) startUpdate(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Version string }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	v, err := s.Updates.view(r.Context())
	if err != nil {
		return nil, err
	}
	switch {
	case v.Asked || v.Last.Active():
		return nil, problem{409, "updating"}
	case !v.CanUpdate:
		return nil, problem{409, "no_updates_here"}
	case in.Version == "" || in.Version != v.Latest:
		return nil, problem{409, "other_version"}
	}
	return done, update.Ask(s.Store.Dir, in.Version)
}

// health tells the update helper on this machine whether this version works.
func (s *Server) health(_ http.ResponseWriter, r *http.Request) (any, error) {
	if a, ok := remote(r); !ok || !a.IsLoopback() || r.Header.Get("X-Forwarded-For") != "" {
		return nil, errNotFound
	}
	_, err := s.Store.Projects(r.Context())
	return map[string]string{"version": s.Version}, err
}
