// SPDX-License-Identifier: AGPL-3.0-or-later

package store

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Upload limits in bytes.
const (
	MaxOriginal = 1 << 30
	MaxView     = 32 << 20
	MaxPicture  = 8 << 20
	MaxSound    = 256 << 20
	maxProject  = 8 << 30
	maxFiles    = 20000
)

const manifestName = "workbench.json"

// ErrNotOurs means that a file is not a Workbench project or backup.
var ErrNotOurs = errors.New("not a Workbench file")

type manifest struct {
	Format  int               `json:"workbenchProject"`
	Project Project           `json:"project"`
	Notes   []Note            `json:"notes"`
	Files   map[string]string `json:"files"` // number in Project -> name in the zip
}

var unsafeName = regexp.MustCompile(`[\x00-\x1f\x7f/\\:*?"<>|]+`)

// SafeName makes a file name that works on every computer.
func SafeName(s string) string {
	s = strings.Trim(unsafeName.ReplaceAllString(s, "_"), " .")
	if r := []rune(s); len(r) > 120 {
		s = string(r[len(r)-120:]) // the end holds the file type
	}
	if s == "" {
		return "file"
	}
	return s
}

// ExportProject writes a zip with the project's original files, and with
// everything another Workbench needs to open it again.
func (s *Store) ExportProject(ctx context.Context, w io.Writer, id int64) error {
	p, err := s.Project(ctx, id)
	if err != nil {
		return err
	}
	notes, err := s.Notes(ctx, NoteFilter{Project: id, Limit: -1})
	if err != nil {
		return err
	}
	m := manifest{Format: 1, Project: p, Notes: notes, Files: map[string]string{}}
	z := zip.NewWriter(w)
	used := map[string]bool{}
	add := func(blob int64, dir, name string) error {
		key := strconv.FormatInt(blob, 10)
		if m.Files[key] != "" {
			return nil
		}
		name = dir + SafeName(name)
		for base, i := name, 2; used[strings.ToLower(name)]; i++ {
			ext := path.Ext(base)
			name = fmt.Sprintf("%s (%d)%s", strings.TrimSuffix(base, ext), i, ext)
		}
		used[strings.ToLower(name)] = true
		m.Files[key] = name
		return zipFile(z, name, s.Path(blob))
	}
	for _, part := range p.Parts {
		for _, v := range part.Versions {
			if err := errors.Join(add(v.FileID, "original files/", v.FileName), add(v.ViewID, "for workbench/", strconv.FormatInt(v.ViewID, 10)+".view")); err != nil {
				return err
			}
		}
	}
	for name, b := range p.Pictures {
		if err := add(b, "pictures/", name+".webp"); err != nil {
			return err
		}
	}
	for _, n := range notes {
		day := time.Unix(n.CreatedAt, 0).Format("2006-01-02 15.04")
		if n.Sound != 0 {
			if err := add(n.Sound, "recordings/", day+path.Ext(n.SoundName)); err != nil {
				return err
			}
		}
		for _, b := range n.Photos {
			if err := add(b, "photos/", day+".jpg"); err != nil {
				return err
			}
		}
	}
	if len(notes) > 0 {
		f, err := z.Create("notes.txt")
		if err != nil {
			return err
		}
		if _, err := io.WriteString(f, readable(notes, m.Files)); err != nil {
			return err
		}
	}
	f, err := z.Create(manifestName)
	if err != nil {
		return err
	}
	e := json.NewEncoder(f)
	e.SetIndent("", " ")
	if err := e.Encode(m); err != nil {
		return err
	}
	return z.Close()
}

// readable is the notes for people, oldest first.
func readable(notes []Note, files map[string]string) string {
	var b strings.Builder
	for _, n := range slices.Backward(notes) {
		b.WriteString(time.Unix(n.CreatedAt, 0).Format("2006-01-02 15:04"))
		if n.PartName != "" {
			b.WriteString(", " + n.PartName)
		}
		b.WriteString("\r\n")
		if n.Text != "" {
			b.WriteString(n.Text + "\r\n")
		}
		for _, id := range append([]int64{n.Sound}, n.Photos...) {
			if name := files[strconv.FormatInt(id, 10)]; name != "" {
				b.WriteString("[" + name + "]\r\n")
			}
		}
		b.WriteString("\r\n")
	}
	return b.String()
}

func zipFile(z *zip.Writer, name, from string) error {
	f, err := os.Open(from) //nolint:gosec // our own files
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	w, err := z.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: time.Now()})
	if err != nil {
		return err
	}
	_, err = io.Copy(w, f)
	return err
}

// ImportProject creates a new project from a project zip.
func (s *Store) ImportProject(ctx context.Context, r io.ReaderAt, size int64) (id int64, err error) {
	z, err := zip.NewReader(r, size)
	if err != nil {
		return 0, ErrNotOurs
	}
	if len(z.File) > maxFiles {
		return 0, ErrTooLarge
	}
	entry := map[string]*zip.File{}
	var total uint64
	for _, f := range z.File {
		entry[f.Name] = f
		total += f.UncompressedSize64
	}
	if total > maxProject {
		return 0, ErrTooLarge
	}
	var m manifest
	mf := entry[manifestName]
	if mf == nil {
		return 0, ErrNotOurs
	}
	rc, err := mf.Open()
	if err != nil {
		return 0, ErrNotOurs
	}
	err = json.NewDecoder(io.LimitReader(rc, 64<<20)).Decode(&m)
	_ = rc.Close()
	if err != nil || m.Format != 1 {
		return 0, ErrNotOurs
	}
	id, err = s.CreateProject(ctx, m.Project.Name)
	if err != nil {
		return 0, err
	}
	defer func() {
		if err != nil {
			_ = s.DeleteProject(context.WithoutCancel(ctx), id)
			id = 0
		}
	}()
	stored := map[int64]int64{}
	add := func(old int64, kind, name string, limit int64) (int64, error) {
		if n, ok := stored[old]; ok {
			return n, nil
		}
		f := entry[m.Files[strconv.FormatInt(old, 10)]]
		if f == nil {
			return 0, ErrNotOurs
		}
		rc, err := f.Open()
		if err != nil {
			return 0, ErrNotOurs
		}
		defer func() { _ = rc.Close() }()
		b, err := s.AddBlob(ctx, id, kind, SafeName(name), rc, limit)
		if errors.Is(err, zip.ErrChecksum) || errors.Is(err, io.ErrUnexpectedEOF) {
			err = ErrNotOurs
		}
		if err == nil && kind == "view" {
			err = CheckView(s.Path(b.ID))
		}
		stored[old] = b.ID
		return b.ID, err
	}
	next := -1
	part := map[int64]int{}
	for i := range m.Project.Parts {
		p := &m.Project.Parts[i]
		part[p.ID] = i
		if p.ID == m.Project.NextPart {
			next = i
		}
		for j := range p.Versions {
			v := &p.Versions[j]
			if v.FileID, err = add(v.FileID, "original", v.FileName, MaxOriginal); err != nil {
				return id, err
			}
			if v.ViewID, err = add(v.ViewID, "view", "view", MaxView); err != nil {
				return id, err
			}
		}
	}
	ids, err := s.AddParts(ctx, id, m.Project.Parts)
	if err != nil {
		return id, err
	}
	for name, old := range m.Project.Pictures {
		if name == "light" || name == "dark" {
			if _, err = add(old, "picture", name, MaxPicture); err != nil {
				return id, err
			}
		}
	}
	for i := len(m.Notes) - 1; i >= 0; i-- {
		n := m.Notes[i]
		in := NewNote{Text: n.Text, Seconds: n.Seconds, CreatedAt: n.CreatedAt}
		if n.Part != 0 {
			at, ok := part[n.Part]
			if !ok {
				return id, ErrNotOurs
			}
			in.Part = ids[at]
		}
		if n.Sound != 0 {
			if in.Sound, err = add(n.Sound, "sound", n.SoundName, MaxSound); err != nil {
				return id, err
			}
		}
		for _, b := range n.Photos {
			b, err = add(b, "photo", "photo.jpg", MaxPicture)
			if err != nil {
				return id, err
			}
			in.Photos = append(in.Photos, b)
		}
		if _, err = s.AddNote(ctx, id, in); err != nil {
			return id, err
		}
	}
	c := ProjectChange{NextStep: &m.Project.NextStep}
	if next >= 0 {
		c.NextPart = &ids[next]
	}
	err = s.UpdateProject(ctx, id, c)
	return id, err
}

const backupMark = "workbench-backup.txt"

// Backup writes everything into one zip while Workbench keeps running.
func (s *Store) Backup(ctx context.Context, w io.Writer) error {
	dir, err := os.MkdirTemp(s.Dir, "backup-")
	if err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(dir) }()
	copyPath := filepath.Join(dir, DBName)
	if _, err := s.DB.ExecContext(ctx, "VACUUM INTO ?", copyPath); err != nil {
		return err
	}
	snap, err := openDB(copyPath)
	if err != nil {
		return err
	}
	blobs, err := (&Store{DB: snap}).allBlobs(ctx)
	if err := errors.Join(err, snap.Close()); err != nil {
		return err
	}
	z := zip.NewWriter(w)
	f, err := z.Create(backupMark)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(f, "Workbench backup, made %s.\nPut it back with: sudo workbench restore FILE\n", time.Now().Format("2006-01-02 15:04")); err != nil {
		return err
	}
	if err := zipFile(z, DBName, copyPath); err != nil {
		return err
	}
	for _, b := range blobs {
		err := zipFile(z, "files/"+strconv.FormatInt(b.ID, 10), s.Path(b.ID))
		// A file deleted during the backup is left out; any other loss is not normal.
		if errors.Is(err, os.ErrNotExist) {
			if _, gone := s.Blob(ctx, b.ID); errors.Is(gone, ErrNotFound) {
				continue
			}
		}
		if err != nil {
			return err
		}
	}
	return z.Close()
}

func (s *Store) allBlobs(ctx context.Context) ([]Blob, error) {
	rows, err := s.DB.QueryContext(ctx, "SELECT id,size,sha256 FROM blobs")
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var list []Blob
	for rows.Next() {
		var b Blob
		if err := rows.Scan(&b.ID, &b.Size, &b.SHA256); err != nil {
			return nil, err
		}
		list = append(list, b)
	}
	return list, rows.Err()
}

var backupFile = regexp.MustCompile(`^files/[0-9]{1,18}$`)

// Unpack puts a backup into the new, empty folder dir and checks that the
// database is whole and every file is there, unchanged. It reports how many
// projects it holds.
func Unpack(ctx context.Context, zipPath, dir string) (projects int, err error) {
	z, err := zip.OpenReader(zipPath)
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, os.ErrPermission) {
		return 0, err
	}
	if err != nil {
		return 0, ErrNotOurs
	}
	defer func() { _ = z.Close() }()
	if err := os.MkdirAll(filepath.Join(dir, "files"), 0o750); err != nil {
		return 0, err
	}
	ours := false
	for _, f := range z.File {
		switch {
		case f.Name == backupMark:
			ours = true
			continue
		case f.Name != DBName && !backupFile.MatchString(f.Name):
			return 0, ErrNotOurs
		}
		if err := unzip(f, filepath.Join(dir, filepath.FromSlash(f.Name))); err != nil {
			return 0, fmt.Errorf("%s: %w", f.Name, err)
		}
	}
	if !ours {
		return 0, ErrNotOurs
	}
	s, err := Open(dir)
	if err != nil {
		return 0, err
	}
	defer func() { err = errors.Join(err, s.Close()) }()
	var ok string
	if err := s.DB.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&ok); err != nil || ok != "ok" {
		return 0, fmt.Errorf("the backup's database is damaged (%s) %w", ok, err)
	}
	blobs, err := s.allBlobs(ctx)
	if err != nil {
		return 0, err
	}
	for _, b := range blobs {
		sum, err := sha(s.Path(b.ID))
		if err != nil || sum != b.SHA256 {
			return 0, fmt.Errorf("file %d in the backup is missing or damaged", b.ID)
		}
	}
	err = s.DB.QueryRowContext(ctx, "SELECT count(*) FROM projects").Scan(&projects)
	return projects, err
}

func unzip(f *zip.File, to string) error {
	r, err := f.Open()
	if err != nil {
		return err
	}
	defer func() { _ = r.Close() }()
	w, err := os.OpenFile(to, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640) //nolint:gosec // the name was checked against fixed patterns
	if err != nil {
		return err
	}
	_, err = io.Copy(w, r) //nolint:gosec // the owner's own backup, as large as their data
	return errors.Join(err, w.Close())
}

func sha(p string) (string, error) {
	f, err := os.Open(p) //nolint:gosec // our own numbered files
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	_, err = io.Copy(h, f)
	return hex.EncodeToString(h.Sum(nil)), err
}
