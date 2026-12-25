// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/azzzooiho/workbench/internal/release"
	"github.com/azzzooiho/workbench/internal/update"
)

func TestUpdatePage(t *testing.T) {
	c, st := start(t)
	get := func() (v updateView) {
		t.Helper()
		if err := json.Unmarshal(c.want(200, "GET", "/api/update", nil), &v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	c.updates.list = []release.Release{{Version: "1.3.0-beta.1", Test: true}, {Version: "1.2.5"}, {Version: "1.2.4"}, {Version: "1.2.3"}, {Version: "1.0.0"}}
	if v := get(); v.Latest != "1.2.5" || len(v.News) != 2 || v.Auto || v.Test || !v.CanUpdate {
		t.Fatalf("%+v", v)
	}
	c.want(200, "POST", "/api/update/options", map[string]bool{"test": true})
	if v := get(); v.Latest != "1.3.0-beta.1" || v.Auto {
		t.Fatalf("%+v", v)
	}
	c.want(200, "POST", "/api/update/options", map[string]bool{"test": false})
	c.want(409, "POST", "/api/update", map[string]string{"version": "1.2.4"})
	c.want(200, "POST", "/api/update", map[string]string{"version": "1.2.5"})
	if b, err := os.ReadFile(filepath.Join(st.Dir, update.Request)); err != nil || string(b) != "1.2.5" {
		t.Fatal(string(b), err)
	}
	c.want(409, "POST", "/api/update", map[string]string{"version": "1.2.5"})
	c.updates.list = c.updates.list[3:]
	if v := get(); v.Latest != "" || len(v.News) != 1 || v.News[0].Version != "1.2.3" || !v.Asked {
		t.Fatalf("%+v", v)
	}
}

func TestHealthIsOnlyForThisMachine(t *testing.T) {
	c, _ := start(t)
	c.want(404, "GET", "/api/health", nil)
	c.from = "127.0.0.1:9"
	c.want(200, "GET", "/api/health", nil)
	c.header = map[string]string{"X-Forwarded-For": "100.101.1.2"}
	c.want(404, "GET", "/api/health", nil)
}
