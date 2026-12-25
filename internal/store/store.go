// SPDX-License-Identifier: AGPL-3.0-or-later

// Package store keeps projects, parts and files: a SQLite database, and one
// folder with every uploaded file under its number.
package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"time"

	_ "modernc.org/sqlite" // the database driver
)

// ErrNotFound means that the thing does not exist.
var ErrNotFound = errors.New("not found")

// ErrTooLarge means that an uploaded file is over its limit.
var ErrTooLarge = errors.New("file too large")

// migrations run in order, once each; never edit one that was released.
var migrations = []string{`
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sessions (hash BLOB PRIMARY KEY, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL);
CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, next_step TEXT NOT NULL DEFAULT '',
  next_part INTEGER NOT NULL DEFAULT 0, archived_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE blobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX blobs_project ON blobs(project_id);
CREATE TABLE parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL, material TEXT NOT NULL DEFAULT 'PLA', color TEXT NOT NULL DEFAULT '',
  quantity INTEGER NOT NULL DEFAULT 1, printing INTEGER NOT NULL DEFAULT 0,
  printed INTEGER NOT NULL DEFAULT 0, fitted INTEGER NOT NULL DEFAULT 0,
  hours REAL NOT NULL DEFAULT 0, grams REAL NOT NULL DEFAULT 0, source TEXT NOT NULL DEFAULT '',
  placements TEXT NOT NULL DEFAULT '[]');
CREATE INDEX parts_project ON parts(project_id);
CREATE TABLE versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, file_id INTEGER NOT NULL REFERENCES blobs(id), view_id INTEGER NOT NULL REFERENCES blobs(id),
  scale REAL NOT NULL DEFAULT 1, size TEXT NOT NULL DEFAULT '[0,0,0]', volume REAL NOT NULL DEFAULT 0,
  holes TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);
CREATE INDEX versions_part ON versions(part_id);
`, `
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  part_id INTEGER REFERENCES parts(id) ON DELETE SET NULL, key TEXT NOT NULL UNIQUE, text TEXT NOT NULL DEFAULT '',
  sound_id INTEGER REFERENCES blobs(id), seconds REAL NOT NULL DEFAULT 0,
  speech TEXT NOT NULL DEFAULT '', speech_id INTEGER REFERENCES blobs(id), created_at INTEGER NOT NULL);
CREATE INDEX notes_project ON notes(project_id);
CREATE INDEX notes_part ON notes(part_id);
CREATE TABLE note_photos (
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE, blob_id INTEGER NOT NULL REFERENCES blobs(id),
  PRIMARY KEY (note_id, blob_id));
CREATE TABLE words (heard TEXT PRIMARY KEY, meant TEXT NOT NULL);
`}

// Store is the open database and its files.
type Store struct {
	DB  *sql.DB
	Dir string
}

// DBName is the database's file name inside the data folder.
const DBName = "workbench.db"

func openDB(path string) (*sql.DB, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(10000)&_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)&_txlock=immediate")
	if err == nil {
		db.SetMaxOpenConns(1)
	}
	return db, err
}

// Open opens the data folder, creating or upgrading the database.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(filepath.Join(dir, "files"), 0o750); err != nil {
		return nil, err
	}
	db, err := openDB(filepath.Join(dir, DBName))
	if err != nil {
		return nil, err
	}
	s := &Store{DB: db, Dir: dir}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) migrate() error {
	var v int
	if err := s.DB.QueryRowContext(context.Background(), "PRAGMA user_version").Scan(&v); err != nil {
		return err
	}
	if v > len(migrations) {
		return fmt.Errorf("the data was written by a newer version of Workbench (%d, this one knows %d); install the newest version", v, len(migrations))
	}
	for ; v < len(migrations); v++ {
		err := s.Tx(context.Background(), func(tx *sql.Tx) error {
			if _, err := tx.ExecContext(context.Background(), migrations[v]); err != nil {
				return err
			}
			_, err := tx.ExecContext(context.Background(), "PRAGMA user_version = "+strconv.Itoa(v+1))
			return err
		})
		if err != nil {
			return fmt.Errorf("upgrade database to %d: %w", v+1, err)
		}
	}
	return nil
}

// Close closes the database.
func (s *Store) Close() error { return s.DB.Close() }

// Tx runs f in a transaction. Inside f, use only tx: there is one connection.
func (s *Store) Tx(ctx context.Context, f func(*sql.Tx) error) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := f(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

// Setting returns a stored value, or "".
func (s *Store) Setting(ctx context.Context, key string) (string, error) {
	var v string
	err := s.DB.QueryRowContext(ctx, "SELECT value FROM settings WHERE key=?", key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

// SetSetting stores a value.
func (s *Store) SetSetting(ctx context.Context, key, value string) error {
	_, err := s.DB.ExecContext(ctx, "INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", key, value)
	return err
}

// Blob is one stored file. Originals are kept exactly as they were uploaded.
type Blob struct {
	ID        int64  `json:"id"`
	ProjectID int64  `json:"-"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	SHA256    string `json:"sha256"`
}

// Path is where a file is kept.
func (s *Store) Path(id int64) string {
	return filepath.Join(s.Dir, "files", strconv.FormatInt(id, 10))
}

// AddBlob stores a file completely, or not at all.
func (s *Store) AddBlob(ctx context.Context, project int64, kind, name string, r io.Reader, limit int64) (Blob, error) {
	b := Blob{ProjectID: project, Kind: kind, Name: name}
	tmp, err := os.CreateTemp(filepath.Join(s.Dir, "files"), "new-")
	if err != nil {
		return b, err
	}
	defer func() { _ = tmp.Close(); _ = os.Remove(tmp.Name()) }()
	h := sha256.New()
	b.Size, err = io.Copy(io.MultiWriter(tmp, h), io.LimitReader(r, limit+1))
	if err != nil {
		return b, err
	}
	if b.Size > limit {
		return b, ErrTooLarge
	}
	b.SHA256 = hex.EncodeToString(h.Sum(nil))
	if err := errors.Join(tmp.Chmod(0o640), tmp.Sync()); err != nil {
		return b, err
	}
	err = s.Tx(ctx, func(tx *sql.Tx) error {
		if err := exists(ctx, tx, "projects", project); err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, "INSERT INTO blobs(project_id,kind,name,size,sha256,created_at) VALUES (?,?,?,?,?,?)",
			project, kind, name, b.Size, b.SHA256, time.Now().Unix())
		if err != nil {
			return err
		}
		if b.ID, err = res.LastInsertId(); err != nil {
			return err
		}
		return os.Rename(tmp.Name(), s.Path(b.ID))
	})
	return b, err
}

// Blob looks up a file.
func (s *Store) Blob(ctx context.Context, id int64) (Blob, error) {
	var b Blob
	err := s.DB.QueryRowContext(ctx, "SELECT id,project_id,kind,name,size,sha256 FROM blobs WHERE id=?", id).
		Scan(&b.ID, &b.ProjectID, &b.Kind, &b.Name, &b.Size, &b.SHA256)
	if errors.Is(err, sql.ErrNoRows) {
		return b, ErrNotFound
	}
	return b, err
}

func exists(ctx context.Context, tx *sql.Tx, table string, id int64) error {
	var n int
	err := tx.QueryRowContext(ctx, "SELECT 1 FROM "+table+" WHERE id=?", id).Scan(&n) //nolint:gosec // table is a constant
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

// Clean removes files that nothing uses: uploads that were never finished
// (after a day), and files whose project or part was deleted.
func (s *Store) Clean(ctx context.Context) error {
	old := time.Now().Add(-24 * time.Hour)
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM blobs WHERE created_at < ? AND kind <> 'picture'
		AND id NOT IN (SELECT file_id FROM versions UNION SELECT view_id FROM versions UNION SELECT blob_id FROM note_photos
			UNION SELECT sound_id FROM notes WHERE sound_id IS NOT NULL UNION SELECT speech_id FROM notes WHERE speech_id IS NOT NULL)`, old.Unix()); err != nil {
		return err
	}
	rows, err := s.DB.QueryContext(ctx, "SELECT id FROM blobs")
	if err != nil {
		return err
	}
	keep := map[string]bool{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			_ = rows.Close()
			return err
		}
		keep[strconv.FormatInt(id, 10)] = true
	}
	if err := errors.Join(rows.Err(), rows.Close()); err != nil {
		return err
	}
	dir, err := os.ReadDir(filepath.Join(s.Dir, "files"))
	if err != nil {
		return err
	}
	for _, e := range dir {
		if info, err := e.Info(); err == nil && !keep[e.Name()] && info.ModTime().Before(old) {
			_ = os.Remove(filepath.Join(s.Dir, "files", e.Name()))
		}
	}
	return nil
}
