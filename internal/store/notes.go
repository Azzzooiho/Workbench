// SPDX-License-Identifier: AGPL-3.0-or-later

package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// Limits for one note.
const (
	MaxNote   = 20000 // characters
	maxPhotos = 20
)

// What is known about turning a note's recording into text.
const (
	SpeechNone    = ""        // no text wanted, or typed by hand
	SpeechWaiting = "waiting" // its turn comes when speech to text is on
	SpeechDone    = "done"
	SpeechEmpty   = "empty" // no words were heard
	SpeechFailed  = "failed"
)

// Note is something learned while making: text, a recording, photos.
type Note struct {
	ID          int64   `json:"id"`
	Project     int64   `json:"project"`
	ProjectName string  `json:"projectName"`
	Part        int64   `json:"part"` // 0 means the whole project
	PartName    string  `json:"partName"`
	Text        string  `json:"text"`
	Sound       int64   `json:"sound"`
	SoundName   string  `json:"soundName"`
	Seconds     float64 `json:"seconds"`
	Speech      string  `json:"speech"`
	Photos      []int64 `json:"photos"`
	CreatedAt   int64   `json:"createdAt"`
}

// NewNote is a note to add. Key makes sending it twice harmless.
type NewNote struct {
	Key       string  `json:"key"`
	Part      int64   `json:"part"`
	Text      string  `json:"text"`
	Sound     int64   `json:"sound"`
	Speech    int64   `json:"speech"` // the recording as a WAV file, for the speech program
	Seconds   float64 `json:"seconds"`
	Photos    []int64 `json:"photos"`
	CreatedAt int64   `json:"createdAt"`
}

func cleanText(s string) (string, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, "\r\n", "\n"))
	if len([]rune(s)) > MaxNote {
		return "", ErrInvalid
	}
	return s, nil
}

func owns(ctx context.Context, tx *sql.Tx, project, blob int64, kind string) error {
	var n int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM blobs WHERE id=? AND project_id=? AND kind=?", blob, project, kind).Scan(&n); err != nil {
		return err
	}
	if n != 1 {
		return ErrInvalid
	}
	return nil
}

func partOf(ctx context.Context, tx *sql.Tx, project, part int64) error {
	if part == 0 {
		return nil
	}
	var n int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM parts WHERE id=? AND project_id=?", part, project).Scan(&n); err != nil {
		return err
	}
	if n != 1 {
		return ErrInvalid
	}
	return nil
}

func orNull(id int64) any {
	if id == 0 {
		return nil
	}
	return id
}

// AddNote saves a note. A note that was sent before is not added again.
func (s *Store) AddNote(ctx context.Context, project int64, n NewNote) (int64, error) {
	text, err := cleanText(n.Text)
	if err != nil {
		return 0, err
	}
	if n.Key == "" {
		n.Key = rand.Text()
	}
	now := time.Now().Unix()
	if n.CreatedAt <= 0 || n.CreatedAt > now {
		n.CreatedAt = now
	}
	if len(n.Key) > 64 || len(n.Photos) > maxPhotos || !finite(1e6, n.Seconds) || n.Seconds < 0 || text == "" && n.Sound == 0 && len(n.Photos) == 0 || n.Sound == 0 && n.Speech != 0 {
		return 0, ErrInvalid
	}
	var id int64
	err = s.changeProject(ctx, project, func(tx *sql.Tx) error {
		err := tx.QueryRowContext(ctx, "SELECT id FROM notes WHERE key=?", n.Key).Scan(&id)
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		// A part deleted in the meantime must not cost the note.
		if partOf(ctx, tx, project, n.Part) != nil {
			n.Part = 0
		}
		speech := SpeechNone
		if n.Sound != 0 {
			if err := owns(ctx, tx, project, n.Sound, "sound"); err != nil {
				return err
			}
		}
		if n.Speech != 0 {
			if err := owns(ctx, tx, project, n.Speech, "speech"); err != nil {
				return err
			}
			speech = SpeechWaiting
		}
		res, err := tx.ExecContext(ctx, "INSERT INTO notes(project_id,part_id,key,text,sound_id,seconds,speech,speech_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)",
			project, orNull(n.Part), n.Key, text, orNull(n.Sound), n.Seconds, speech, orNull(n.Speech), n.CreatedAt)
		if err != nil {
			return err
		}
		if id, err = res.LastInsertId(); err != nil {
			return err
		}
		return addPhotos(ctx, tx, project, id, n.Photos)
	})
	return id, err
}

func addPhotos(ctx context.Context, tx *sql.Tx, project, note int64, photos []int64) error {
	for _, b := range photos {
		if err := owns(ctx, tx, project, b, "photo"); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO note_photos VALUES (?,?)", note, b); err != nil {
			return err
		}
	}
	return nil
}

// NoteFilter chooses notes. Zero fields choose all.
type NoteFilter struct {
	Project, Part int64
	Words         string
	Limit         int // 0 means 200, below 0 all
}

// Notes returns notes, the newest first; with Words, the best match first.
func (s *Store) Notes(ctx context.Context, f NoteFilter) ([]Note, error) {
	if f.Limit == 0 {
		f.Limit = 200
	}
	limit := f.Limit
	if f.Words != "" {
		limit = -1
	}
	list := []Note{}
	at := map[int64]int{}
	err := s.Tx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `SELECT n.id,n.project_id,p.name,coalesce(n.part_id,0),coalesce(t.name,''),n.text,coalesce(n.sound_id,0),coalesce(b.name,''),n.seconds,n.speech,n.created_at
			FROM notes n JOIN projects p ON p.id=n.project_id LEFT JOIN parts t ON t.id=n.part_id LEFT JOIN blobs b ON b.id=n.sound_id
			WHERE (?1=0 OR n.project_id=?1) AND (?2=0 OR n.part_id=?2) ORDER BY n.created_at DESC, n.id DESC LIMIT ?3`, f.Project, f.Part, limit)
		if err != nil {
			return err
		}
		for rows.Next() {
			n := Note{Photos: []int64{}}
			if err := rows.Scan(&n.ID, &n.Project, &n.ProjectName, &n.Part, &n.PartName, &n.Text, &n.Sound, &n.SoundName, &n.Seconds, &n.Speech, &n.CreatedAt); err != nil {
				_ = rows.Close()
				return err
			}
			at[n.ID] = len(list)
			list = append(list, n)
		}
		if err := errors.Join(rows.Err(), rows.Close()); err != nil {
			return err
		}
		return each(ctx, tx, "SELECT h.note_id,h.blob_id FROM note_photos h JOIN notes n ON n.id=h.note_id WHERE ?1=0 OR n.project_id=?1 ORDER BY h.blob_id", f.Project, func(r *sql.Rows) error {
			var note, blob int64
			err := r.Scan(&note, &blob)
			if i, ok := at[note]; ok {
				list[i].Photos = append(list[i].Photos, blob)
			}
			return err
		})
	})
	if err == nil && f.Words != "" {
		list = search(list, f.Words)
		if f.Limit > 0 && len(list) > f.Limit {
			list = list[:f.Limit]
		}
	}
	return list, err
}

// NoteChange holds the fields to change; nil fields stay.
type NoteChange struct {
	Text   *string `json:"text"`
	Part   *int64  `json:"part"`
	Photos []int64 `json:"photos"` // to add
	Speech *int64  `json:"speech"` // try again: a new WAV file, or 0 for the one that is there
}

func (s *Store) changeNote(ctx context.Context, id int64, f func(tx *sql.Tx, project int64) error) error {
	var project int64
	err := s.DB.QueryRowContext(ctx, "SELECT project_id FROM notes WHERE id=?", id).Scan(&project)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	return s.changeProject(ctx, project, func(tx *sql.Tx) error { return f(tx, project) })
}

// UpdateNote changes a note.
func (s *Store) UpdateNote(ctx context.Context, id int64, c NoteChange) error {
	return s.changeNote(ctx, id, func(tx *sql.Tx, project int64) error {
		if c.Text != nil {
			text, err := cleanText(*c.Text)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "UPDATE notes SET text=? WHERE id=?", text, id); err != nil {
				return err
			}
		}
		if c.Part != nil {
			if err := partOf(ctx, tx, project, *c.Part); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "UPDATE notes SET part_id=? WHERE id=?", orNull(*c.Part), id); err != nil {
				return err
			}
		}
		if len(c.Photos) > 0 {
			var have int
			if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM note_photos WHERE note_id=?", id).Scan(&have); err != nil {
				return err
			}
			if have+len(c.Photos) > maxPhotos {
				return ErrInvalid
			}
			if err := addPhotos(ctx, tx, project, id, c.Photos); err != nil {
				return err
			}
		}
		if c.Speech == nil {
			return nil
		}
		if *c.Speech != 0 {
			if err := owns(ctx, tx, project, *c.Speech, "speech"); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, "UPDATE notes SET speech_id=? WHERE id=?", *c.Speech, id); err != nil {
				return err
			}
		}
		// Only a note without text: words that were corrected must survive.
		res, err := tx.ExecContext(ctx, "UPDATE notes SET speech='waiting' WHERE id=? AND text='' AND speech_id IS NOT NULL", id)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return ErrInvalid
		}
		return nil
	})
}

// dropBlobs deletes the rows of files; the files follow once that is certain.
func dropBlobs(ctx context.Context, tx *sql.Tx, ids []int64) error {
	for _, b := range ids {
		if _, err := tx.ExecContext(ctx, "DELETE FROM blobs WHERE id=?", b); err != nil {
			return err
		}
	}
	return nil
}

// DeleteNote deletes a note with its recording and photos.
func (s *Store) DeleteNote(ctx context.Context, id int64) error {
	var files []int64
	err := s.changeNote(ctx, id, func(tx *sql.Tx, _ int64) error {
		if err := each(ctx, tx, `SELECT blob_id FROM note_photos WHERE note_id=?1 UNION SELECT sound_id FROM notes WHERE id=?1 AND sound_id IS NOT NULL
			UNION SELECT speech_id FROM notes WHERE id=?1 AND speech_id IS NOT NULL`, id, func(r *sql.Rows) error {
			var b int64
			err := r.Scan(&b)
			files = append(files, b)
			return err
		}); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM notes WHERE id=?", id); err != nil {
			return err
		}
		return dropBlobs(ctx, tx, files)
	})
	if err == nil {
		s.removeFiles(files)
	}
	return err
}

// NextSpeech returns the oldest note that waits for its text, and its WAV
// file. The note is 0 when there is none.
func (s *Store) NextSpeech(ctx context.Context) (note, wav int64, err error) {
	err = s.DB.QueryRowContext(ctx, "SELECT id,speech_id FROM notes WHERE speech='waiting' AND speech_id IS NOT NULL ORDER BY id LIMIT 1").Scan(&note, &wav)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return note, wav, err
}

// WaitingSpeech counts the notes that wait for their text.
func (s *Store) WaitingSpeech(ctx context.Context) (n int, err error) {
	err = s.DB.QueryRowContext(ctx, "SELECT count(*) FROM notes WHERE speech='waiting'").Scan(&n)
	return n, err
}

// SpeechResult stores what was heard. Text that was typed in the meantime
// wins. The WAV file goes once it is no longer needed; the recording stays.
func (s *Store) SpeechResult(ctx context.Context, note, wav int64, text string, failed bool) error {
	state := SpeechDone
	switch {
	case failed:
		state = SpeechFailed
	case text == "":
		state = SpeechEmpty
	}
	dropped := false
	err := s.Tx(ctx, func(tx *sql.Tx) error {
		// Not when the note is gone, or was given another WAV file meanwhile.
		res, err := tx.ExecContext(ctx, "UPDATE notes SET speech=?, text=CASE WHEN text='' THEN ? ELSE text END WHERE id=? AND speech_id=?", state, text, note, wav)
		if err != nil || failed {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil
		}
		dropped = true
		if _, err := tx.ExecContext(ctx, "UPDATE notes SET speech_id=NULL WHERE id=?", note); err != nil {
			return err
		}
		return dropBlobs(ctx, tx, []int64{wav})
	})
	if err == nil && dropped {
		s.removeFiles([]int64{wav})
	}
	return err
}

// Word is a mistake the speech program makes, and what was meant.
type Word struct {
	Heard string `json:"heard"`
	Meant string `json:"meant"`
}

// Words returns the owner's own words.
func (s *Store) Words(ctx context.Context) ([]Word, error) {
	list := []Word{}
	err := s.Tx(ctx, func(tx *sql.Tx) error {
		return each(ctx, tx, "SELECT heard,meant FROM words WHERE ?=0 ORDER BY meant,heard", 0, func(r *sql.Rows) error {
			var w Word
			err := r.Scan(&w.Heard, &w.Meant)
			list = append(list, w)
			return err
		})
	})
	return list, err
}

// SetWord adds or replaces a word. An empty meaning removes it.
func (s *Store) SetWord(ctx context.Context, w Word) error {
	w.Heard = strings.ToLower(strings.Join(strings.Fields(w.Heard), " "))
	w.Meant = strings.Join(strings.Fields(w.Meant), " ")
	if w.Heard == "" || len(w.Heard) > 200 || len(w.Meant) > 200 {
		return ErrInvalid
	}
	if w.Meant == "" {
		_, err := s.DB.ExecContext(ctx, "DELETE FROM words WHERE heard=?", w.Heard)
		return err
	}
	_, err := s.DB.ExecContext(ctx, "INSERT INTO words VALUES (?,?) ON CONFLICT(heard) DO UPDATE SET meant=excluded.meant", w.Heard, w.Meant)
	return err
}
