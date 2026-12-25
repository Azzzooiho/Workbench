// SPDX-License-Identifier: AGPL-3.0-or-later

// Package update replaces Workbench by a newer version, and goes back by
// itself when that version does not work.
//
// The web part has no special rights. All it can do is write down a version
// number in its own folder. This package runs as root in a service of its
// own and does one fixed job with that number: get that release from the
// project, check its signature, install it.
package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/azzzooiho/workbench/internal/release"
	"github.com/azzzooiho/workbench/internal/store"
)

// Request is the file in the data folder that holds the wanted version.
const Request = "update-request"

// DefaultDir is the helper's own folder. The web part can only read the state.
const DefaultDir = "/var/lib/workbench-update"

// Phases of an update.
const (
	Downloading = "downloading"
	Installing  = "installing"
	Checking    = "checking"
	GoingBack   = "going_back"
	Done        = "done"
	WentBack    = "went_back"
	Failed      = "failed" // nothing was changed, unless Problem is "stuck"
)

// State is how the last update goes or went.
type State struct {
	Phase    string `json:"phase"`
	From     string `json:"from"`
	To       string `json:"to"`
	Problem  string `json:"problem"` // a code the pages explain
	Detail   string `json:"detail"`
	Started  int64  `json:"started"`
	Finished int64  `json:"finished"`
}

// Active reports whether the update still runs.
func (s State) Active() bool { return s.Phase != "" && s.Finished == 0 }

// ReadState reads the state; there is none before the first update.
func ReadState(dir string) (s State, err error) {
	b, err := os.ReadFile(filepath.Join(dir, "state.json")) //nolint:gosec // a fixed place
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return s, err
	}
	return s, json.Unmarshal(b, &s)
}

// Ask writes down the wanted version for the helper.
func Ask(data, version string) error {
	if !release.Valid(version) {
		return errors.New("not a version")
	}
	tmp := filepath.Join(data, Request+".new")
	if err := os.WriteFile(tmp, []byte(version), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(data, Request))
}

// Asked reports whether a request waits for the helper.
func Asked(data string) bool { _, err := os.Lstat(filepath.Join(data, Request)); return err == nil }

// System is what the helper needs from the machine; tests replace it.
type System interface {
	Installed(ctx context.Context) (string, error)
	Install(ctx context.Context, deb string) error
	Stop(ctx context.Context) error
	Start(ctx context.Context) error
	// Works returns nil when this version answers and can read its data.
	Works(ctx context.Context, version string) error
	Crashes(ctx context.Context) int
	Log(ctx context.Context) string
}

// Helper does the update.
type Helper struct {
	Dir, Data string
	Source    *release.Source
	Sys       System
	Log       *slog.Logger
	// Patience is how long a version may take to start, Settle how long it
	// must then keep working.
	Patience, Settle, Every time.Duration
}

func (h *Helper) file(name string) string { return filepath.Join(h.Dir, "work", name) }

func (h *Helper) save(s State) error {
	b, err := json.Marshal(s)
	if err != nil {
		return err
	}
	tmp := filepath.Join(h.Dir, "state.new")
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644) //nolint:gosec // the pages read it
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	if err := errors.Join(err, f.Chmod(0o644), f.Sync(), f.Close()); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(h.Dir, "state.json"))
}

func (h *Helper) finish(s State, phase, problem string, err error) error {
	s.Phase, s.Problem, s.Finished = phase, problem, time.Now().Unix()
	if err != nil {
		s.Detail = strings.TrimSpace(s.Detail + "\n" + err.Error())
		h.Log.Error("update ended", "phase", phase, "problem", problem, "error", err)
	} else {
		h.Log.Info("update ended", "phase", phase, "version", s.To)
	}
	return h.save(s)
}

// take reads and removes the request. The web part could put anything there.
func (h *Helper) take(root *os.Root) (string, error) {
	f, err := root.OpenFile(Request, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}
	var b []byte
	if err == nil {
		b, err = io.ReadAll(io.LimitReader(f, 64))
		_ = f.Close()
	}
	if err := errors.Join(err, root.Remove(Request)); err != nil {
		return "", err
	}
	if v := strings.TrimSpace(string(b)); release.Valid(v) {
		return v, nil
	}
	return "", errors.New("the request is not a version")
}

// Run does what was asked. It also runs when the machine starts: if the power
// went during an update, it goes back to the old version.
func (h *Helper) Run(ctx context.Context) error {
	if err := errors.Join(os.MkdirAll(h.Dir, 0o755), os.Chmod(h.Dir, 0o755), os.MkdirAll(h.file(""), 0o700)); err != nil { //nolint:gosec // the pages read the state in it
		return err
	}
	last, err := ReadState(h.Dir)
	if err != nil {
		h.Log.Warn("the last update's state cannot be read", "error", err)
		last = State{}
	}
	root, err := os.OpenRoot(h.Data)
	if err != nil {
		return err
	}
	defer func() { _ = root.Close() }()
	if last.Active() {
		if last.Phase == Downloading {
			if err := h.finish(last, Failed, "interrupted", nil); err != nil {
				return err
			}
		} else if err := h.goBack(ctx, root, last, "interrupted", nil); err != nil {
			return err
		}
	}
	v, err := h.take(root)
	if err != nil || v == "" {
		return err
	}
	return h.update(ctx, root, v)
}

func problemOf(err error) string {
	switch {
	case errors.Is(err, release.ErrUnsigned):
		return "unsigned"
	case errors.Is(err, release.ErrChanged):
		return "changed"
	case errors.Is(err, syscall.ENOSPC):
		return "disk_full"
	}
	return "download"
}

func (h *Helper) update(ctx context.Context, root *os.Root, v string) error {
	from, err := h.Sys.Installed(ctx)
	s := State{Phase: Downloading, From: from, To: v, Started: time.Now().Unix()}
	if err != nil {
		return h.finish(s, Failed, "download", err)
	}
	if !release.Newer(v, from) {
		return h.finish(s, Failed, "not_newer", nil)
	}
	if err := h.save(s); err != nil {
		return err
	}
	if err := h.Source.Download(ctx, v, h.file("new.deb")); err != nil {
		return h.finish(s, Failed, problemOf(err), err)
	}
	// The way back is fetched before anything changes.
	if err := h.Source.Download(ctx, from, h.file("old.deb")); err != nil {
		return h.finish(s, Failed, "no_way_back", err)
	}
	if err := h.Sys.Stop(ctx); err != nil {
		return h.finish(s, Failed, "copy", errors.Join(err, h.Sys.Start(ctx)))
	}
	if err := h.keep(root); err != nil {
		problem := "copy"
		if errors.Is(err, syscall.ENOSPC) {
			problem = "disk_full"
		}
		return h.finish(s, Failed, problem, errors.Join(err, h.Sys.Start(ctx)))
	}
	s.Phase = Installing
	if err := h.save(s); err != nil {
		return errors.Join(err, h.Sys.Start(ctx))
	}
	if err := h.Sys.Install(ctx, h.file("new.deb")); err != nil {
		return h.goBack(ctx, root, s, "install", err)
	}
	s.Phase = Checking
	if err := h.save(s); err != nil {
		h.Log.Warn("the state could not be saved", "error", err)
	}
	if err := errors.Join(h.Sys.Start(ctx), h.watch(ctx, v)); err != nil {
		return h.goBack(ctx, root, s, "broken", fmt.Errorf("%w\n%s", err, h.Sys.Log(ctx)))
	}
	h.clean()
	return h.finish(s, Done, "", nil)
}

func (h *Helper) clean() {
	for _, name := range append([]string{"new.deb", "old.deb"}, dbFiles...) {
		_ = os.Remove(h.file(name))
	}
}

// goBack puts the old version and its data back.
func (h *Helper) goBack(ctx context.Context, root *os.Root, s State, problem string, cause error) error {
	h.Log.Error("going back to the old version", "problem", problem, "error", cause)
	s.Phase = GoingBack
	if err := h.save(s); err != nil {
		h.Log.Warn("the state could not be saved", "error", err)
	}
	try := func() error {
		if err := h.Sys.Stop(ctx); err != nil {
			return err
		}
		// First the data, because installing starts the old version.
		if err := h.putBack(root); err != nil {
			return err
		}
		if err := h.Sys.Install(ctx, h.file("old.deb")); err != nil {
			return err
		}
		return errors.Join(h.Sys.Start(ctx), h.watch(ctx, s.From))
	}
	err := try()
	if err != nil {
		h.Log.Warn("going back failed, trying once more", "error", err)
		err = try()
	}
	if err != nil { // the files stay, for a repair by hand
		return h.finish(s, Failed, "stuck", errors.Join(cause, err))
	}
	h.clean()
	return h.finish(s, WentBack, problem, cause)
}

const manyCrashes = 3

// watch waits until the version works, and keeps working for a while.
func (h *Helper) watch(ctx context.Context, v string) error {
	end := time.Now().Add(h.Patience)
	var since time.Time
	for {
		err := h.Sys.Works(ctx, v)
		switch {
		case err != nil:
			since = time.Time{}
			if time.Now().After(end) || h.Sys.Crashes(ctx) >= manyCrashes {
				return err
			}
		case since.IsZero():
			since = time.Now()
		case time.Since(since) >= h.Settle:
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(h.Every):
		}
	}
}

var dbFiles = []string{store.DBName, store.DBName + "-wal", store.DBName + "-shm"}

// keep copies the database of the stopped service.
func (h *Helper) keep(root *os.Root) error {
	for i, name := range dbFiles {
		if err := os.Remove(h.file(name)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		// Never through a link: the web part owns this folder.
		in, err := root.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
		if i > 0 && errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		out, err := os.OpenFile(h.file(name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err == nil {
			_, err = io.Copy(out, in)
			err = errors.Join(err, out.Sync(), out.Close())
		}
		if err := errors.Join(err, in.Close()); err != nil {
			return err
		}
	}
	return nil
}

// putBack restores the copy, owned like the folder it goes into.
func (h *Helper) putBack(root *os.Root) error {
	if _, err := os.Stat(h.file(store.DBName)); err != nil {
		return err
	}
	st, err := root.Stat(".")
	if err != nil {
		return err
	}
	for _, name := range dbFiles {
		if err := root.Remove(name); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	for _, name := range dbFiles {
		in, err := os.Open(h.file(name))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		out, err := root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o640)
		if err == nil {
			_, err = io.Copy(out, in)
			if o, ok := st.Sys().(*syscall.Stat_t); ok && os.Geteuid() == 0 {
				err = errors.Join(err, out.Chown(int(o.Uid), int(o.Gid)))
			}
			err = errors.Join(err, out.Sync(), out.Close())
		}
		if err := errors.Join(err, in.Close()); err != nil {
			return err
		}
	}
	return nil
}
