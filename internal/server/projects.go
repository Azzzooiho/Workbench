// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"bytes"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/azzzooiho/workbench/internal/speech"
	"github.com/azzzooiho/workbench/internal/store"
)

func (s *Server) createProject(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Name string }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	n, err := s.Store.CreateProject(r.Context(), in.Name)
	return map[string]int64{"id": n}, err
}

func (s *Server) updateProject(w http.ResponseWriter, r *http.Request) (any, error) {
	var c store.ProjectChange
	if err := read(w, r, &c); err != nil {
		return nil, err
	}
	return done, s.Store.UpdateProject(r.Context(), id(r), c)
}

func (s *Server) deleteProject(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Name string }
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	p, err := s.Store.Project(r.Context(), id(r))
	if err != nil {
		return nil, err
	}
	if in.Name != p.Name {
		return nil, problem{400, "wrong_name"}
	}
	return done, s.Store.DeleteProject(r.Context(), p.ID)
}

// upload stores one file: an original, a light copy to look at, the project's
// picture, or something that belongs to a note.
func (s *Server) upload(w http.ResponseWriter, r *http.Request) (any, error) {
	kind, name, limit := r.PathValue("kind"), store.SafeName(r.URL.Query().Get("name")), int64(0)
	var body io.Reader = r.Body
	switch kind {
	case "original":
		limit = store.MaxOriginal
	case "view":
		limit = store.MaxView
	case "picture":
		limit = store.MaxPicture
		if name != "light" && name != "dark" {
			return nil, errInvalid
		}
		head := make([]byte, 512)
		n, err := io.ReadFull(r.Body, head)
		if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) {
			return nil, errInvalid
		}
		if t := http.DetectContentType(head[:n]); t != "image/webp" && t != "image/png" {
			return nil, errInvalid
		}
		body = io.MultiReader(bytes.NewReader(head[:n]), r.Body)
	case "photo", "sound":
		limit = store.MaxPicture
		known, code := photoType, problem{400, "not_a_photo"}
		if kind == "sound" {
			limit, known, code = store.MaxSound, soundType, problem{400, "not_a_recording"}
		}
		head := make([]byte, 512)
		n, err := io.ReadFull(r.Body, head)
		if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) || known(head[:n]) == "" {
			return nil, code
		}
		body = io.MultiReader(bytes.NewReader(head[:n]), r.Body)
	case "speech":
		limit = speech.MaxWAV
	default:
		return nil, errNotFound
	}
	b, err := s.Store.AddBlob(r.Context(), id(r), kind, name, body, limit)
	if err != nil {
		return nil, err
	}
	switch kind {
	case "view": // a refused view is unused, so the tidying removes it
		err = store.CheckView(s.Store.Path(b.ID))
	case "speech": // the same
		if speech.CheckWAV(s.Store.Path(b.ID)) != nil {
			err = problem{400, "not_a_recording"}
		}
	case "picture":
		err = s.Store.SetPicture(r.Context(), b)
	}
	return map[string]int64{"id": b.ID}, err
}

func (s *Server) addParts(w http.ResponseWriter, r *http.Request) (any, error) {
	var parts []store.Part
	if err := read(w, r, &parts); err != nil {
		return nil, err
	}
	ids, err := s.Store.AddParts(r.Context(), id(r), parts)
	return map[string]any{"ids": ids}, err
}

func (s *Server) updatePart(w http.ResponseWriter, r *http.Request) (any, error) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	return done, s.Store.ChangePart(r.Context(), id(r), func(p *store.Part) error {
		was := p.ID
		placed := p.Placements
		p.Placements = nil // a new list replaces the old one, it is not mixed with it
		r.Body = io.NopCloser(bytes.NewReader(body))
		if err := read(w, r, p); err != nil {
			return err
		}
		if p.Placements == nil {
			p.Placements = placed
		}
		p.ID = was
		return nil
	})
}

func (s *Server) addVersion(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Version store.Version
		Reprint bool
	}
	if err := read(w, r, &in); err != nil {
		return nil, err
	}
	return done, s.Store.AddVersion(r.Context(), id(r), in.Version, in.Reprint)
}

func attachment(w http.ResponseWriter, name string) {
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": name}))
}

func (s *Server) file(w http.ResponseWriter, r *http.Request) (any, error) {
	b, err := s.Store.Blob(r.Context(), id(r))
	if err != nil {
		return nil, err
	}
	f, err := os.Open(s.Store.Path(b.ID))
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	// A number always means the same bytes.
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	switch b.Kind {
	case "picture", "photo", "sound": // an imported project may hold anything, so look again
		head := make([]byte, 512)
		n, _ := io.ReadFull(f, head)
		t := photoType(head[:n])
		if b.Kind == "sound" {
			t = soundType(head[:n])
		}
		if t == "" {
			t = "application/octet-stream"
		}
		w.Header().Set("Content-Type", t)
	default:
		w.Header().Set("Content-Type", "application/octet-stream")
		attachment(w, b.Name)
	}
	http.ServeContent(w, r, "", time.Time{}, f)
	return nil, nil
}

// stream sends a zip that is made on the way. When it fails halfway, the
// connection is cut so that the browser reports a failed download.
func (s *Server) stream(w http.ResponseWriter, name string, f func(io.Writer) error) (any, error) {
	w.Header().Set("Content-Type", "application/zip")
	attachment(w, name)
	if err := f(w); err != nil {
		s.Log.Error("download failed", "name", name, "error", err)
		panic(http.ErrAbortHandler)
	}
	return nil, nil
}

func (s *Server) downloadProject(w http.ResponseWriter, r *http.Request) (any, error) {
	p, err := s.Store.Project(r.Context(), id(r))
	if err != nil {
		return nil, err
	}
	return s.stream(w, store.SafeName(p.Name)+".zip", func(o io.Writer) error { return s.Store.ExportProject(r.Context(), o, p.ID) })
}

func (s *Server) backup(w http.ResponseWriter, r *http.Request) (any, error) {
	return s.stream(w, "workbench-backup-"+time.Now().Format("2006-01-02")+".zip", func(o io.Writer) error { return s.Store.Backup(r.Context(), o) })
}

func (s *Server) importProject(w http.ResponseWriter, r *http.Request) (any, error) {
	f, err := os.CreateTemp(s.Store.Dir, "import-")
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close(); _ = os.Remove(f.Name()) }()
	n, err := io.Copy(f, http.MaxBytesReader(w, r.Body, 4<<30))
	if err != nil {
		return nil, err
	}
	p, err := s.Store.ImportProject(r.Context(), f, n)
	if errors.Is(err, store.ErrInvalid) {
		err = store.ErrNotOurs
	}
	if err != nil {
		return nil, err
	}
	w.Header().Set("Location", "/project/"+strconv.FormatInt(p, 10))
	return map[string]int64{"id": p}, nil
}
