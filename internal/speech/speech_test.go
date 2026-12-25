// SPDX-License-Identifier: AGPL-3.0-or-later

package speech

import (
	"bytes"
	"context"
	"encoding/base64"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/azzzooiho/workbench/internal/store"
)

func sound(seconds float64, quiet ...float64) []byte {
	b := make([]byte, 2*int(seconds*rate))
	for i := range len(b) / 2 {
		b[2*i+1] = 0x20
		for _, q := range quiet {
			if at := float64(i) / rate; at > q && at < q+0.4 {
				b[2*i+1] = 0
			}
		}
	}
	return b
}

func TestPieces(t *testing.T) {
	var got []float64
	total := 0
	for _, p := range pieces(sound(50, 14, 17, 30)) {
		got = append(got, float64(len(p)/2)/rate)
		total += len(p)
	}
	if total != 50*rate*2 || len(got) != 3 || got[0] < 17 || got[0] > 17.4 || got[0]+got[1] < 30 || got[0]+got[1] > 30.4 {
		t.Fatal(got, total)
	}
	for _, p := range pieces(sound(190)) {
		if len(p) > 2*longest {
			t.Fatal("too long", len(p))
		}
	}
	if len(pieces(nil)) != 0 {
		t.Fatal("a piece of nothing")
	}
}

func TestWords(t *testing.T) {
	words := []store.Word{{Heard: "cerveau", Meant: "servo"}, {Heard: "vies", Meant: "vis"}, {Heard: "deux puces", Meant: "TPU"}, {Heard: "essieu avant", Meant: "axe"}}
	for in, want := range map[string]string{
		"Le support du cerveau est fragile.": "Le support du servo est fragile.",
		"Vies M3, des vies, envies, viesé":   "vis M3, des vis, envies, viesé",
		"en Deux  puces décollent":           "en TPU décollent",
		"viesvies vies":                      "viesvies vis",
		"rien":                               "rien",
		"":                                   "",
	} {
		if got := fix(in, words); got != want {
			t.Errorf("%q became %q", in, got)
		}
	}
}

// A tar.bz2 with x/tokens.txt ("tokens") and x/other ("no").
const (
	packed      = "QlpoOTFBWSZTWd/H2dQAAJh7gMmAAARAAfeABCBiSZ5ACIggAHISpDQaMgNAyeSBVFTJ6IDJkeoPUD9b1wLlpBakRCF+dEsTPTiowQhImN/xkvayhtSQrW5Dte0rswycnNTFSTVZauIvwjSdiDRTrsc7BFKUhqMYH4u5IpwoSG/j7OoA"
	sumOfTokens = "c51e455b41df6c017327e16001dd064b8b6733faeaa69b23d9bd79c8079237d5"
)

func TestFetch(t *testing.T) {
	data, err := base64.StdEncoding.DecodeString(packed)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/half" {
			data := data[:len(data)/2]
			_, _ = w.Write(data)
			return
		}
		_, _ = w.Write(data)
	}))
	defer srv.Close()
	dir := filepath.Join(t.TempDir(), "speech")
	good := map[string]string{"tokens.txt": sumOfTokens}
	for path, want := range map[string]map[string]string{"/half": good, "/changed": {"tokens.txt": "00"}, "/missing": {"tokens.txt": sumOfTokens, "gone": "11"}} {
		if err := fetch(t.Context(), srv.Client(), srv.URL+path, dir, want, func(int) {}); err == nil {
			t.Error("accepted", path)
		}
		if _, err := os.Stat(dir); err == nil {
			t.Fatal("left something behind", path)
		}
	}
	n := 0
	if err := fetch(t.Context(), srv.Client(), srv.URL, dir, good, func(k int) { n += k }); err != nil || n == 0 {
		t.Fatal(err, n)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "tokens.txt")); err != nil || string(b) != "tokens" {
		t.Fatal(string(b), err)
	}
}

func engine(t *testing.T, script string) (*Engine, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	prog := filepath.Join(t.TempDir(), "hear")
	if err := os.WriteFile(prog, []byte("#!/bin/sh\n"+script), 0o700); err != nil { //nolint:gosec // it must run
		t.Fatal(err)
	}
	e := New(st, prog, slog.New(slog.DiscardHandler))
	e.memory = func() int64 { return 4e9 }
	if err := os.Mkdir(e.Dir, 0o700); err != nil {
		t.Fatal(err)
	}
	return e, st
}

func note(t *testing.T, st *store.Store, seconds float64) (id, wav int64) {
	t.Helper()
	ctx := context.Background()
	p, err := st.CreateProject(ctx, "Lamp")
	if err != nil {
		t.Fatal(err)
	}
	pcm := sound(seconds)
	add := func(kind string) int64 {
		b, err := st.AddBlob(ctx, p, kind, "a.wav", bytes.NewReader(append(header(len(pcm)/2), pcm...)), MaxWAV)
		if err != nil {
			t.Fatal(err)
		}
		return b.ID
	}
	s, w := add("sound"), add("speech")
	if err := CheckWAV(st.Path(w)); err != nil {
		t.Fatal(err)
	}
	id, err = st.AddNote(ctx, p, store.NewNote{Sound: s, Speech: w, Seconds: seconds})
	if err != nil {
		t.Fatal(err)
	}
	return id, w
}

func get(t *testing.T, st *store.Store) store.Note {
	t.Helper()
	l, err := st.Notes(context.Background(), store.NoteFilter{})
	if err != nil || len(l) != 1 {
		t.Fatal(l, err)
	}
	return l[0]
}

func TestEngine(t *testing.T) {
	ctx := context.Background()
	e, st := engine(t, `echo noise >&2; echo '{"lang": "", "text": " Le cerveau est cassé.", "tokens":[]}'`)
	_, wav := note(t, st, 25) // two pieces
	if e.step(ctx) || get(t, st).Speech != store.SpeechWaiting {
		t.Fatal("it worked while switched off")
	}
	if err := os.Mkdir(e.Dir, 0o700); err != nil { // switched off, it had deleted the model
		t.Fatal(err)
	}
	if err := st.SetWord(ctx, store.Word{Heard: "Cerveau", Meant: "servo"}); err != nil {
		t.Fatal(err)
	}
	if err := e.Turn(ctx, true); err != nil {
		t.Fatal(err)
	}
	e.memory = func() int64 { return 1e9 }
	if e.step(ctx) {
		t.Fatal("it worked without enough memory")
	}
	if s, err := e.Status(ctx); err != nil || !s.Tight || s.Waiting != 1 || s.State != Ready {
		t.Fatal(s, err)
	}
	e.memory = func() int64 { return 4e9 }
	if !e.step(ctx) {
		t.Fatal("nothing done")
	}
	n := get(t, st)
	if n.Text != "Le servo est cassé. Le servo est cassé." || n.Speech != store.SpeechDone {
		t.Fatalf("%+v", n)
	}
	if _, err := os.Stat(st.Path(wav)); !os.IsNotExist(err) {
		t.Fatal("the WAV file is still there")
	}
	if _, err := os.Stat(st.Path(n.Sound)); err != nil {
		t.Fatal("the recording is gone", err)
	}
}

func TestFailureKeepsTheNote(t *testing.T) {
	ctx := context.Background()
	e, st := engine(t, "echo broken >&2; exit 3")
	id, wav := note(t, st, 2)
	if err := e.Turn(ctx, true); err != nil {
		t.Fatal(err)
	}
	e.step(ctx)
	if n := get(t, st); n.Speech != store.SpeechFailed || n.Sound == 0 {
		t.Fatalf("%+v", n)
	}
	// Try again, while the owner types.
	again := int64(0)
	if err := st.UpdateNote(ctx, id, store.NoteChange{Speech: &again}); err != nil {
		t.Fatal(err)
	}
	mine := "typed by hand"
	if err := st.UpdateNote(ctx, id, store.NoteChange{Text: &mine}); err != nil {
		t.Fatal(err)
	}
	if err := st.SpeechResult(ctx, id, wav, "heard", false); err != nil {
		t.Fatal(err)
	}
	if n := get(t, st); n.Text != mine {
		t.Fatalf("the typed text was replaced: %+v", n)
	}
	if err := st.UpdateNote(ctx, id, store.NoteChange{Speech: &again}); err == nil {
		t.Fatal("a note with text was put in the queue")
	}
}

func TestParse(t *testing.T) {
	if s, err := parse("file\n{\"text\": \" oui \"}\n----\n"); err != nil || s != "oui" {
		t.Fatal(s, err)
	}
	if _, err := parse("nothing"); err == nil {
		t.Fatal("no answer was accepted")
	}
}
