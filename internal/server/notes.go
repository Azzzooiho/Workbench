// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"bytes"
	"net/http"
	"strconv"

	"github.com/azzzooiho/workbench/internal/store"
)

func photoType(head []byte) string {
	switch t := http.DetectContentType(head); t {
	case "image/jpeg", "image/png", "image/webp":
		return t
	}
	return ""
}

// soundType knows what browsers and the recorders of phones make.
func soundType(head []byte) string {
	at := func(i int, s string) bool { return len(head) >= i+len(s) && string(head[i:i+len(s)]) == s }
	switch {
	case bytes.HasPrefix(head, []byte{0x1a, 0x45, 0xdf, 0xa3}):
		return "audio/webm"
	case at(0, "OggS"):
		return "audio/ogg"
	case at(4, "ftyp3gp"):
		return "audio/3gpp"
	case at(4, "ftyp"):
		return "audio/mp4"
	case at(0, "RIFF") && at(8, "WAVE"):
		return "audio/wav"
	case at(0, "#!AMR"):
		return "audio/amr"
	case at(0, "fLaC"):
		return "audio/flac"
	case at(0, "ID3"), len(head) > 1 && head[0] == 0xff && head[1]&0xe6 == 0xe2:
		return "audio/mpeg"
	case len(head) > 1 && head[0] == 0xff && head[1]&0xf6 == 0xf0:
		return "audio/aac"
	}
	return ""
}

func (s *Server) addNote(w http.ResponseWriter, r *http.Request) (any, error) {
	var in store.NewNote
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	n, err := s.Store.AddNote(r.Context(), id(r), in)
	s.Speech.Wake()
	return map[string]int64{"id": n}, err
}

func (s *Server) notes(_ http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	num := func(name string) int64 { n, _ := strconv.ParseInt(q.Get(name), 10, 64); return n }
	return s.Store.Notes(r.Context(), store.NoteFilter{Project: num("project"), Part: num("part"), Words: q.Get("words")})
}

func (s *Server) updateNote(w http.ResponseWriter, r *http.Request) (any, error) {
	var c store.NoteChange
	if err := read(w, r, &c); err != nil {
		return nil, err
	}
	err := s.Store.UpdateNote(r.Context(), id(r), c)
	s.Speech.Wake()
	return done, err
}

func (s *Server) turnSpeech(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ On bool }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	if err := s.Speech.Turn(r.Context(), in.On); err != nil {
		return nil, err
	}
	return s.Speech.Status(r.Context())
}

func (s *Server) setWord(w http.ResponseWriter, r *http.Request) (any, error) {
	var in store.Word
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	if err := s.Store.SetWord(r.Context(), in); err != nil {
		return nil, err
	}
	return s.Store.Words(r.Context())
}
