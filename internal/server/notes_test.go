// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"

	"github.com/azzzooiho/workbench/internal/store"
)

var (
	webm = []byte("\x1a\x45\xdf\xa3 a recording")
	jpeg = []byte("\xff\xd8\xff a photo")
)

func (c *client) notes(query string) []store.Note {
	c.t.Helper()
	var l []store.Note
	if err := json.Unmarshal(c.want(200, "GET", "/api/notes"+query, nil), &l); err != nil {
		c.t.Fatal(err)
	}
	return l
}

func TestNotes(t *testing.T) {
	c, st := start(t)
	pr, p := c.lamp()
	part := pr.Parts[0].ID
	c.want(400, "POST", p+"/files/sound?name=a.webm", []byte("<html>"))
	c.want(400, "POST", p+"/files/photo?name=a.svg", []byte("<svg>"))
	c.want(400, "POST", p+"/files/speech", []byte("RIFF"))
	sound, photo := c.id("POST", p+"/files/sound?name=a.webm", webm), c.id("POST", p+"/files/photo?name=a.jpg", jpeg)
	c.want(400, "POST", p+"/notes", map[string]any{"text": "  "})
	c.want(400, "POST", p+"/notes", map[string]any{"text": "x", "photos": []int64{sound}})
	body := map[string]any{"key": "k1", "part": part, "sound": sound, "seconds": 4.5, "photos": []int64{photo}, "text": "Les vis étaient trop longues", "createdAt": 1700000000}
	note := c.id("POST", p+"/notes", body)
	if again := c.id("POST", p+"/notes", body); again != note {
		t.Fatal("sent twice, saved twice")
	}
	typed := c.id("POST", p+"/notes", map[string]any{"text": "Buy a bulb"})
	l := c.notes("?project=" + str(pr.ID))
	if len(l) != 2 || l[0].ID != typed || l[1].PartName != "Foot" || l[1].ProjectName != "Reading lamp" || l[1].CreatedAt != 1700000000 || l[1].Photos[0] != photo {
		t.Fatalf("%+v", l)
	}
	if l := c.notes("?part=" + str(part)); len(l) != 1 || l[0].ID != note {
		t.Fatalf("%+v", l)
	}
	if l := c.notes("?words=longeus+vis"); len(l) != 1 || l[0].ID != note {
		t.Fatalf("%+v", l)
	}
	if got := c.project(p); got.Notes != 2 || got.Parts[0].Notes != 1 {
		t.Fatalf("%+v", got)
	}
	w := c.do("GET", "/api/files/"+str(sound), nil)
	if w.Header().Get("Content-Type") != "audio/webm" || !bytes.Equal(w.Body.Bytes(), webm) {
		t.Fatal(w.Header())
	}
	path := "/api/notes/" + str(typed)
	c.want(200, "PATCH", path, map[string]any{"text": "Buy two bulbs", "part": part})
	c.want(400, "PATCH", path, map[string]any{"part": 999})
	c.want(400, "PATCH", path, map[string]any{"speech": 0}) // there is no recording
	// The part goes, its notes stay with the project.
	c.want(200, "DELETE", "/api/parts/"+str(part), nil)
	if l := c.notes(""); len(l) != 2 || l[0].Part != 0 || l[0].Text != "Buy two bulbs" {
		t.Fatalf("%+v", l)
	}
	c.want(200, "DELETE", "/api/notes/"+str(note), nil)
	for _, f := range []int64{sound, photo} {
		if _, err := os.Stat(st.Path(f)); !os.IsNotExist(err) {
			t.Fatal("a deleted note's file is still there")
		}
	}
	c.want(200, "DELETE", p, map[string]string{"name": "Reading lamp"})
	if len(c.notes("")) != 0 {
		t.Fatal("the project's notes are still there")
	}
}

func TestNotesTravelWithTheProject(t *testing.T) {
	c, st := start(t)
	pr, p := c.lamp()
	sound, photo := c.id("POST", p+"/files/sound?name=a.webm", webm), c.id("POST", p+"/files/photo?name=a.jpg", jpeg)
	c.id("POST", p+"/notes", map[string]any{"part": pr.Parts[0].ID, "sound": sound, "text": "Foot wobbles", "seconds": 3, "photos": []int64{photo}, "createdAt": 1700000000})
	c.id("POST", p+"/notes", map[string]any{"text": "Second"})
	if err := st.Clean(t.Context()); err != nil {
		t.Fatal(err)
	}
	b := c.want(200, "GET", p+"/download", nil)
	z, err := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	if err != nil {
		t.Fatal(err)
	}
	f, err := z.Open("notes.txt")
	if err != nil {
		t.Fatal(err)
	}
	text, _ := io.ReadAll(f)
	if s := string(text); !strings.Contains(s, "Foot wobbles") || !strings.Contains(s, "[recordings/") || strings.Index(s, "Foot") > strings.Index(s, "Second") {
		t.Fatal(s)
	}
	n := c.id("POST", "/api/projects/import", b)
	l := c.notes("?project=" + str(n))
	if len(l) != 2 || l[0].Text != "Second" || l[1].PartName != "Foot" || l[1].Seconds != 3 || l[1].CreatedAt != 1700000000 || len(l[1].Photos) != 1 || l[1].Sound == sound {
		t.Fatalf("%+v", l)
	}
	if got := c.want(200, "GET", "/api/files/"+str(l[1].Sound), nil); !bytes.Equal(got, webm) {
		t.Fatal("the recording changed")
	}
}

func TestSpeechAndWords(t *testing.T) {
	c, _ := start(t)
	if b := string(c.want(200, "GET", "/api/speech", nil)); !strings.Contains(b, `"state":"off"`) {
		t.Fatal("speech to text must start switched off:", b)
	}
	c.want(200, "POST", "/api/words", map[string]string{"heard": " Cerveau ", "meant": "servo"})
	if b := string(c.want(200, "GET", "/api/words", nil)); !strings.Contains(b, `{"heard":"cerveau","meant":"servo"}`) {
		t.Fatal(b)
	}
	if b := string(c.want(200, "POST", "/api/words", map[string]string{"heard": "cerveau", "meant": ""})); strings.TrimSpace(b) != "[]" {
		t.Fatal(b)
	}
}
