// SPDX-License-Identifier: AGPL-3.0-or-later

package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

const unit = "workbench.service"

// Debian is the real machine.
type Debian struct{ Port string }

func run(ctx context.Context, name string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...) //nolint:gosec // fixed programs and words
	cmd.Env = append(os.Environ(), "DEBIAN_FRONTEND=noninteractive", "LC_ALL=C.UTF-8")
	out, err := cmd.CombinedOutput()
	s := strings.TrimSpace(string(out))
	if err != nil {
		return s, fmt.Errorf("%s: %w: %s", name, err, s[max(0, len(s)-800):])
	}
	return s, nil
}

// Installed returns the version in the form releases have.
func (Debian) Installed(ctx context.Context) (string, error) {
	v, err := run(ctx, "dpkg-query", "-W", "-f=${Version}", "workbench")
	return strings.Replace(v, "~", "-", 1), err
}

// Install installs a package, also an older one.
func (Debian) Install(ctx context.Context, deb string) error {
	_, err := run(ctx, "apt-get", "install", "-y", "-q", "--allow-downgrades", "--reinstall", "--no-install-recommends", "-o", "DPkg::Lock::Timeout=300", "-o", "APT::Sandbox::User=root", deb)
	if err == nil {
		return nil
	}
	// After a power cut dpkg may have to finish something first.
	_, _ = run(ctx, "dpkg", "--force-confdef", "--configure", "-a")
	if _, again := run(ctx, "dpkg", "-i", deb); again != nil {
		return errors.Join(err, again)
	}
	return nil
}

// Stop stops the web part.
func (Debian) Stop(ctx context.Context) error {
	_, err := run(ctx, "systemctl", "stop", unit)
	return err
}

// Start starts the web part, also after it crashed too often.
func (Debian) Start(ctx context.Context) error {
	_, _ = run(ctx, "systemctl", "reset-failed", unit)
	_, err := run(ctx, "systemctl", "start", unit)
	return err
}

// Works asks the web part how it is.
func (d Debian) Works(ctx context.Context, version string) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://127.0.0.1:"+d.Port+"/api/health", nil)
	if err != nil {
		return err
	}
	res, err := (&http.Client{Transport: &http.Transport{DisableKeepAlives: true}}).Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	var v struct{ Version string }
	if err := json.NewDecoder(res.Body).Decode(&v); err != nil || res.StatusCode != http.StatusOK {
		return fmt.Errorf("it answered %s", res.Status)
	}
	if v.Version != version {
		return fmt.Errorf("version %q answers instead of %s", v.Version, version)
	}
	return nil
}

// Crashes counts how often it was started again.
func (Debian) Crashes(ctx context.Context) int {
	s, _ := run(ctx, "systemctl", "show", "-P", "NRestarts", unit)
	n, _ := strconv.Atoi(s)
	return n
}

// Log is the end of what the web part wrote.
func (Debian) Log(ctx context.Context) string {
	s, _ := run(ctx, "journalctl", "-u", unit, "-n", "15", "--no-pager", "-o", "cat")
	return s
}
