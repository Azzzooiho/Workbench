// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestSecurePort(t *testing.T) {
	const us = "http://127.0.0.1:7425"
	for in, want := range map[string]string{
		`{}`: "443 false",
		`{"TCP":{"443":{"HTTPS":true}},"Web":{"box.x.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8420"}}}}}`:            "8443 false",
		`{"TCP":{"443":{},"8443":{"HTTPS":true}},"Web":{"box.x.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:7425"}}}}}`: "8443 true",
	} {
		var s serveStatus
		if err := json.Unmarshal([]byte(in), &s); err != nil {
			t.Fatal(err)
		}
		port, ready, err := chooseHTTPS(s, us)
		if got := port + map[bool]string{true: " true", false: " false"}[ready]; err != nil || got != want {
			t.Errorf("%s: %s %v", in, got, err)
		}
	}
	if _, _, err := chooseHTTPS(serveStatus{TCP: map[string]json.RawMessage{"443": nil, "8443": nil, "10443": nil}}, us); err == nil {
		t.Error("took a used port")
	}
}

func TestListenPort(t *testing.T) {
	f := filepath.Join(t.TempDir(), "workbench")
	if p := listenPort(f); p != "7425" {
		t.Error(p)
	}
	if err := os.WriteFile(f, []byte("# WORKBENCH_LISTEN=:1\nWORKBENCH_LISTEN=:7500\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if p := listenPort(f); p != "7500" {
		t.Error(p)
	}
}
