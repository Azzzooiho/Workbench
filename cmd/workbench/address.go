// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
)

const noHTTPS = `Tailscale may not make secure addresses yet. You switch that on once:

  1. Open https://login.tailscale.com/admin/dns
  2. Press "Enable HTTPS" at the bottom. If "MagicDNS" is off, enable it first.
  3. Type this command again.

Good to know: the name of this machine then appears in a public list of
certificates. Nobody outside your Tailscale network can open it`

type tailscaleStatus struct {
	BackendState string
	CertDomains  []string
	Self         struct{ DNSName string }
}

type serveStatus struct {
	TCP map[string]json.RawMessage
	Web map[string]struct {
		Handlers map[string]struct{ Proxy string }
	}
}

// chooseHTTPS finds where Workbench already is, or a port nothing uses, so
// that other programs keep their address.
func chooseHTTPS(s serveStatus, target string) (port string, ready bool, err error) {
	for host, web := range s.Web {
		if h, ok := web.Handlers["/"]; ok && h.Proxy == target {
			return host[strings.LastIndex(host, ":")+1:], true, nil
		}
	}
	for _, p := range []string{"443", "8443", "10443"} {
		if _, used := s.TCP[p]; !used {
			return p, false, nil
		}
	}
	return "", false, errors.New("other programs already use the secure ports 443, 8443 and 10443 in Tailscale. Nothing was changed")
}

// listenPort is the port the installed service uses.
func listenPort(file string) string {
	port := "7425"
	f, err := os.Open(file) //nolint:gosec // our own settings file
	if err != nil {
		return port
	}
	defer func() { _ = f.Close() }()
	for l := bufio.NewScanner(f); l.Scan(); {
		if v, ok := strings.CutPrefix(strings.TrimSpace(l.Text()), "WORKBENCH_LISTEN="); ok {
			p := v[strings.LastIndex(v, ":")+1:]
			if n, err := strconv.Atoi(strings.Trim(p, `"'`)); err == nil && n > 0 {
				port = strconv.Itoa(n)
			}
		}
	}
	return port
}

func ask(v any, args ...string) error {
	out, err := exec.CommandContext(context.Background(), "tailscale", args...).Output() //nolint:gosec // fixed words
	if err != nil {
		var e *exec.ExitError
		if errors.As(err, &e) {
			return fmt.Errorf("tailscale said: %s", strings.TrimSpace(string(e.Stderr)))
		}
		return err
	}
	return json.Unmarshal(out, v)
}

// secureAddress asks Tailscale to answer on https and pass visitors on.
// Tailscale makes and renews the certificate, and only lets in devices of the
// owner. UNVERIFIED against a real Tailscale: tested with a stand-in.
func secureAddress() error {
	if os.Geteuid() != 0 {
		return errors.New("this needs administrator rights. Put sudo in front of the command")
	}
	if _, err := exec.LookPath("tailscale"); err != nil {
		return errors.New("Tailscale is not installed on this machine. Install it first: https://tailscale.com/download/linux") //nolint:staticcheck // a name
	}
	var st tailscaleStatus
	if err := ask(&st, "status", "--json"); err != nil {
		return err
	}
	if st.BackendState != "Running" {
		return errors.New("Tailscale is not switched on here. Type: sudo tailscale up") //nolint:staticcheck // a name
	}
	if len(st.CertDomains) == 0 {
		return errors.New(noHTTPS)
	}
	var sv serveStatus
	if err := ask(&sv, "serve", "status", "--json"); err != nil {
		return err
	}
	target := "http://127.0.0.1:" + listenPort("/etc/default/workbench")
	port, ready, err := chooseHTTPS(sv, target)
	if err != nil {
		return err
	}
	if !ready {
		cmd := exec.CommandContext(context.Background(), "tailscale", "serve", "--bg", "--https="+port, target) //nolint:gosec // our own words
		cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stderr, os.Stderr
		if err := cmd.Run(); err != nil {
			return fmt.Errorf("Tailscale did not make the address. Read its lines above: %w", err) //nolint:staticcheck // a name
		}
	}
	address := "https://" + strings.TrimSuffix(st.Self.DNSName, ".")
	if port != "443" {
		address += ":" + port
	}
	fmt.Printf("\nOpen this address on your phone, with Tailscale switched on:\n\n  %s\n\nThe first time can take half a minute. Sign in there, then the record button works.\nTo stop it later: sudo tailscale serve --https=%s off\n", address, port)
	return nil
}
