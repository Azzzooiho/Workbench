// SPDX-License-Identifier: AGPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"os"
	"strings"
	"time"
)

// Limits that keep one mistake from making a project unusable.
const (
	MaxQuantity = 500
	MaxParts    = 1000
)

// ErrInvalid means that a value is not possible.
var ErrInvalid = errors.New("invalid value")

// Project is one thing being made.
type Project struct {
	ID         int64            `json:"id"`
	Name       string           `json:"name"`
	NextStep   string           `json:"nextStep"`
	NextPart   int64            `json:"nextPart"`
	ArchivedAt int64            `json:"archivedAt"`
	UpdatedAt  int64            `json:"updatedAt"`
	Pictures   map[string]int64 `json:"pictures"`
	Parts      []Part           `json:"parts"`
	Notes      int              `json:"notes"` // how many, with those of the parts
}

// Matrix places one piece: 16 numbers, column by column, in millimetres.
type Matrix [16]float64

// Part is one printed part, needed Quantity times. The pieces that are not
// printing, printed or fitted are still to print.
type Part struct {
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Material string  `json:"material"`
	Color    string  `json:"color"`
	Quantity int     `json:"quantity"`
	Printing int     `json:"printing"`
	Printed  int     `json:"printed"`
	Fitted   int     `json:"fitted"`
	Hours    float64 `json:"hours"` // for one piece; 0 means unknown
	Grams    float64 `json:"grams"`
	Source   string  `json:"source"` // where hours and grams come from: "", "typed" or "sliced"
	// Placements of the pieces, in order. Pieces beyond it have no place yet.
	Placements []Matrix  `json:"placements"`
	Versions   []Version `json:"versions"` // newest first
	Notes      int       `json:"notes"`    // how many
}

// Hole is a round hole found in a model, used to put parts together.
type Hole struct {
	R  float64    `json:"r"`
	Lo [3]float64 `json:"lo"`
	Hi [3]float64 `json:"hi"`
}

// Version is one uploaded model of a part.
type Version struct {
	ID        int64           `json:"id"`
	Number    int             `json:"number"`
	FileID    int64           `json:"fileId"`
	FileName  string          `json:"fileName"`
	ViewID    int64           `json:"viewId"`
	Scale     float64         `json:"scale"` // file units to millimetres
	Size      [3]float64      `json:"size"`
	Volume    float64         `json:"volume"` // cubic centimetres
	Holes     json.RawMessage `json:"holes"`
	CreatedAt int64           `json:"createdAt"`
}

// cleanName tidies a name, or returns ErrInvalid.
func cleanName(s string) (string, error) {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" || len([]rune(s)) > 120 {
		return "", ErrInvalid
	}
	return s, nil
}

func finite(max float64, v ...float64) bool {
	for _, x := range v {
		if math.IsNaN(x) || math.Abs(x) > max {
			return false
		}
	}
	return true
}

func (p *Part) check() error {
	var err error
	if p.Name, err = cleanName(p.Name); err != nil {
		return err
	}
	if p.Placements == nil {
		p.Placements = []Matrix{}
	}
	ok := p.Quantity >= 1 && p.Quantity <= MaxQuantity && p.Printing >= 0 && p.Printed >= 0 && p.Fitted >= 0 &&
		p.Printing+p.Printed+p.Fitted <= p.Quantity && len(p.Placements) <= p.Quantity &&
		len(p.Material) <= 40 && (p.Color == "" || len(p.Color) == 7 && p.Color[0] == '#' && strings.Trim(p.Color[1:], "0123456789abcdefABCDEF") == "") &&
		finite(1e5, p.Hours, p.Grams) && p.Hours >= 0 && p.Grams >= 0 &&
		(p.Source == "" || p.Source == "typed" || p.Source == "sliced")
	for _, m := range p.Placements {
		ok = ok && finite(1e6, m[:]...)
	}
	if !ok {
		return ErrInvalid
	}
	return nil
}

func (v *Version) check() error {
	var holes []Hole
	if len(v.Holes) == 0 {
		v.Holes = json.RawMessage("[]")
	}
	if len(v.Holes) > 256<<10 || json.Unmarshal(v.Holes, &holes) != nil || len(holes) > 1000 ||
		!finite(1e6, v.Scale, v.Size[0], v.Size[1], v.Size[2]) || v.Scale <= 0 || !finite(1e9, v.Volume) || v.Volume < 0 {
		return ErrInvalid
	}
	return nil
}

func asJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err) // plain numbers and strings, checked before
	}
	return string(b)
}

// Projects returns all projects with their parts; the latest worked on first.
func (s *Store) Projects(ctx context.Context) ([]Project, error) { return s.load(ctx, 0) }

// Project returns one project with everything in it.
func (s *Store) Project(ctx context.Context, id int64) (Project, error) {
	if id <= 0 {
		return Project{}, ErrNotFound
	}
	ps, err := s.load(ctx, id)
	if err != nil {
		return Project{}, err
	}
	if len(ps) == 0 {
		return Project{}, ErrNotFound
	}
	return ps[0], nil
}

func each(ctx context.Context, tx *sql.Tx, q string, arg any, f func(*sql.Rows) error) error {
	rows, err := tx.QueryContext(ctx, q, arg)
	if err != nil {
		return err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if err := f(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (s *Store) load(ctx context.Context, id int64) ([]Project, error) {
	list := []Project{}
	err := s.Tx(ctx, func(tx *sql.Tx) error {
		at := map[int64]int{}
		if err := each(ctx, tx, "SELECT id,name,next_step,next_part,archived_at,updated_at,(SELECT count(*) FROM notes WHERE project_id=projects.id) FROM projects WHERE ?1=0 OR id=?1 ORDER BY updated_at DESC, id DESC", id, func(r *sql.Rows) error {
			p := Project{Pictures: map[string]int64{}, Parts: []Part{}}
			err := r.Scan(&p.ID, &p.Name, &p.NextStep, &p.NextPart, &p.ArchivedAt, &p.UpdatedAt, &p.Notes)
			at[p.ID] = len(list)
			list = append(list, p)
			return err
		}); err != nil {
			return err
		}
		if err := each(ctx, tx, "SELECT id,project_id,name FROM blobs WHERE kind='picture' AND (?1=0 OR project_id=?1) ORDER BY id", id, func(r *sql.Rows) error {
			var b, p int64
			var name string
			err := r.Scan(&b, &p, &name)
			list[at[p]].Pictures[name] = b
			return err
		}); err != nil {
			return err
		}
		type spot struct{ project, part int }
		where := map[int64]spot{}
		if err := each(ctx, tx, `SELECT id,project_id,name,material,color,quantity,printing,printed,fitted,hours,grams,source,placements,(SELECT count(*) FROM notes WHERE part_id=parts.id)
			FROM parts WHERE ?1=0 OR project_id=?1 ORDER BY id`, id, func(r *sql.Rows) error {
			var p Part
			var project int64
			var pl string
			if err := r.Scan(&p.ID, &project, &p.Name, &p.Material, &p.Color, &p.Quantity, &p.Printing, &p.Printed, &p.Fitted, &p.Hours, &p.Grams, &p.Source, &pl, &p.Notes); err != nil {
				return err
			}
			i := at[project]
			where[p.ID] = spot{i, len(list[i].Parts)}
			list[i].Parts = append(list[i].Parts, p)
			return json.Unmarshal([]byte(pl), &list[i].Parts[len(list[i].Parts)-1].Placements)
		}); err != nil {
			return err
		}
		return each(ctx, tx, `SELECT v.id,v.part_id,v.number,v.file_id,b.name,v.view_id,v.scale,v.size,v.volume,v.holes,v.created_at
			FROM versions v JOIN blobs b ON b.id=v.file_id JOIN parts p ON p.id=v.part_id WHERE ?1=0 OR p.project_id=?1 ORDER BY v.number DESC`, id, func(r *sql.Rows) error {
			var v Version
			var part int64
			var size, holes string
			if err := r.Scan(&v.ID, &part, &v.Number, &v.FileID, &v.FileName, &v.ViewID, &v.Scale, &size, &v.Volume, &holes, &v.CreatedAt); err != nil {
				return err
			}
			v.Holes = json.RawMessage(holes)
			if err := json.Unmarshal([]byte(size), &v.Size); err != nil {
				return err
			}
			w := where[part]
			p := &list[w.project].Parts[w.part]
			p.Versions = append(p.Versions, v)
			return nil
		})
	})
	return list, err
}

// CreateProject needs only a name.
func (s *Store) CreateProject(ctx context.Context, name string) (int64, error) {
	name, err := cleanName(name)
	if err != nil {
		return 0, err
	}
	now := time.Now().Unix()
	res, err := s.DB.ExecContext(ctx, "INSERT INTO projects(name,created_at,updated_at) VALUES (?,?,?)", name, now, now)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// ProjectChange holds the fields to change; nil fields stay.
type ProjectChange struct {
	Name     *string `json:"name"`
	NextStep *string `json:"nextStep"`
	NextPart *int64  `json:"nextPart"`
	Archived *bool   `json:"archived"`
}

func (s *Store) changeProject(ctx context.Context, id int64, f func(*sql.Tx) error) error {
	return s.Tx(ctx, func(tx *sql.Tx) error {
		if err := exists(ctx, tx, "projects", id); err != nil {
			return err
		}
		if err := f(tx); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "UPDATE projects SET updated_at=? WHERE id=?", time.Now().Unix(), id)
		return err
	})
}

// UpdateProject changes a project.
func (s *Store) UpdateProject(ctx context.Context, id int64, c ProjectChange) error {
	return s.changeProject(ctx, id, func(tx *sql.Tx) error {
		set := func(col string, v any) error {
			_, err := tx.ExecContext(ctx, "UPDATE projects SET "+col+"=? WHERE id=?", v, id) //nolint:gosec // col is a constant
			return err
		}
		if c.Name != nil {
			name, err := cleanName(*c.Name)
			if err != nil {
				return err
			}
			if err := set("name", name); err != nil {
				return err
			}
		}
		if c.NextStep != nil {
			t := strings.TrimSpace(*c.NextStep)
			if len([]rune(t)) > 300 {
				return ErrInvalid
			}
			if err := set("next_step", t); err != nil {
				return err
			}
		}
		if c.NextPart != nil {
			if err := set("next_part", *c.NextPart); err != nil {
				return err
			}
		}
		if c.Archived != nil {
			var at int64
			if *c.Archived {
				at = time.Now().Unix()
			}
			return set("archived_at", at)
		}
		return nil
	})
}

// removeFiles deletes stored files whose rows are gone.
func (s *Store) removeFiles(ids []int64) {
	for _, id := range ids {
		_ = os.Remove(s.Path(id))
	}
}

// DeleteProject deletes a project with all its files.
func (s *Store) DeleteProject(ctx context.Context, id int64) error {
	var files []int64
	err := s.Tx(ctx, func(tx *sql.Tx) error {
		if err := exists(ctx, tx, "projects", id); err != nil {
			return err
		}
		if err := each(ctx, tx, "SELECT id FROM blobs WHERE project_id=?", id, func(r *sql.Rows) error {
			var b int64
			err := r.Scan(&b)
			files = append(files, b)
			return err
		}); err != nil {
			return err
		}
		// Notes and parts first: they point at the files.
		if _, err := tx.ExecContext(ctx, "DELETE FROM notes WHERE project_id=?", id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM parts WHERE project_id=?", id); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, "DELETE FROM projects WHERE id=?", id)
		return err
	})
	if err == nil {
		s.removeFiles(files)
	}
	return err
}

// SetPicture replaces the project's picture called name ("light" or "dark").
func (s *Store) SetPicture(ctx context.Context, b Blob) error {
	var old []int64
	err := s.Tx(ctx, func(tx *sql.Tx) error {
		if err := each(ctx, tx, "SELECT id FROM blobs WHERE kind='picture' AND project_id=?", b.ProjectID, func(r *sql.Rows) error {
			var id int64
			err := r.Scan(&id)
			old = append(old, id)
			return err
		}); err != nil {
			return err
		}
		keep := old[:0]
		for _, id := range old {
			res, err := tx.ExecContext(ctx, "DELETE FROM blobs WHERE id=? AND name=? AND id<>?", id, b.Name, b.ID)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n > 0 {
				keep = append(keep, id)
			}
		}
		old = keep
		return nil
	})
	if err == nil {
		s.removeFiles(old)
	}
	return err
}

func addVersion(ctx context.Context, tx *sql.Tx, project, part int64, v Version) error {
	if err := v.check(); err != nil {
		return err
	}
	// The files must be this project's own.
	var n int
	if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM blobs WHERE project_id=? AND (id=? AND kind='original' OR id=? AND kind='view')",
		project, v.FileID, v.ViewID).Scan(&n); err != nil {
		return err
	}
	if n != 2 {
		return ErrInvalid
	}
	if v.CreatedAt == 0 {
		v.CreatedAt = time.Now().Unix()
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO versions(part_id,number,file_id,view_id,scale,size,volume,holes,created_at)
		VALUES (?1,(SELECT coalesce(max(number),0)+1 FROM versions WHERE part_id=?1),?2,?3,?4,?5,?6,?7,?8)`,
		part, v.FileID, v.ViewID, v.Scale, asJSON(v.Size), v.Volume, string(v.Holes), v.CreatedAt)
	return err
}

// AddParts adds parts, each with at least one version, all or none.
func (s *Store) AddParts(ctx context.Context, project int64, parts []Part) ([]int64, error) {
	ids := []int64{}
	err := s.changeProject(ctx, project, func(tx *sql.Tx) error {
		var have int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM parts WHERE project_id=?", project).Scan(&have); err != nil {
			return err
		}
		if have+len(parts) > MaxParts {
			return ErrInvalid
		}
		for i := range parts {
			p := &parts[i]
			if err := p.check(); err != nil {
				return err
			}
			if len(p.Versions) == 0 {
				return ErrInvalid
			}
			res, err := tx.ExecContext(ctx, `INSERT INTO parts(project_id,name,material,color,quantity,printing,printed,fitted,hours,grams,source,placements)
				VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, project, p.Name, p.Material, p.Color, p.Quantity, p.Printing, p.Printed, p.Fitted, p.Hours, p.Grams, p.Source, asJSON(p.Placements))
			if err != nil {
				return err
			}
			id, err := res.LastInsertId()
			if err != nil {
				return err
			}
			ids = append(ids, id)
			for j := len(p.Versions) - 1; j >= 0; j-- { // oldest first, so numbers count up
				if err := addVersion(ctx, tx, project, id, p.Versions[j]); err != nil {
					return err
				}
			}
		}
		return nil
	})
	return ids, err
}

func (s *Store) partProject(ctx context.Context, part int64) (int64, error) {
	var project int64
	err := s.DB.QueryRowContext(ctx, "SELECT project_id FROM parts WHERE id=?", part).Scan(&project)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotFound
	}
	return project, err
}

// ChangePart loads a part, lets f change it and stores the result.
func (s *Store) ChangePart(ctx context.Context, id int64, f func(*Part) error) error {
	project, err := s.partProject(ctx, id)
	if err != nil {
		return err
	}
	return s.changeProject(ctx, project, func(tx *sql.Tx) error { return changePart(ctx, tx, id, f) })
}

func changePart(ctx context.Context, tx *sql.Tx, id int64, f func(*Part) error) error {
	p := Part{ID: id}
	var pl string
	if err := tx.QueryRowContext(ctx, "SELECT name,material,color,quantity,printing,printed,fitted,hours,grams,source,placements FROM parts WHERE id=?", id).
		Scan(&p.Name, &p.Material, &p.Color, &p.Quantity, &p.Printing, &p.Printed, &p.Fitted, &p.Hours, &p.Grams, &p.Source, &pl); err != nil {
		return err
	}
	if err := json.Unmarshal([]byte(pl), &p.Placements); err != nil {
		return err
	}
	if err := f(&p); err != nil {
		return err
	}
	if err := p.check(); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "UPDATE parts SET name=?,material=?,color=?,quantity=?,printing=?,printed=?,fitted=?,hours=?,grams=?,source=?,placements=? WHERE id=?",
		p.Name, p.Material, p.Color, p.Quantity, p.Printing, p.Printed, p.Fitted, p.Hours, p.Grams, p.Source, asJSON(p.Placements), id)
	return err
}

// AddVersion adds a new model to a part. The old ones stay in its history.
// With reprint, every piece goes back to "to print", and typed or sliced
// numbers are dropped because they belong to the old model.
func (s *Store) AddVersion(ctx context.Context, part int64, v Version, reprint bool) error {
	project, err := s.partProject(ctx, part)
	if err != nil {
		return err
	}
	return s.changeProject(ctx, project, func(tx *sql.Tx) error {
		if err := addVersion(ctx, tx, project, part, v); err != nil {
			return err
		}
		if !reprint {
			return nil
		}
		return changePart(ctx, tx, part, func(p *Part) error {
			p.Printing, p.Printed, p.Fitted, p.Hours, p.Grams, p.Source = 0, 0, 0, 0, 0, ""
			return nil
		})
	})
}

// DeletePart deletes a part and its history. A file that another part also
// uses (one STEP file can hold many parts) stays.
func (s *Store) DeletePart(ctx context.Context, id int64) error {
	project, err := s.partProject(ctx, id)
	if err != nil {
		return err
	}
	var files []int64
	err = s.changeProject(ctx, project, func(tx *sql.Tx) error {
		if err := each(ctx, tx, "SELECT file_id FROM versions WHERE part_id=?1 UNION SELECT view_id FROM versions WHERE part_id=?1", id, func(r *sql.Rows) error {
			var b int64
			err := r.Scan(&b)
			files = append(files, b)
			return err
		}); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM parts WHERE id=?", id); err != nil {
			return err
		}
		gone := files[:0]
		for _, b := range files {
			res, err := tx.ExecContext(ctx, "DELETE FROM blobs WHERE id=?1 AND NOT EXISTS (SELECT 1 FROM versions WHERE file_id=?1 OR view_id=?1)", b)
			if err != nil {
				return err
			}
			if n, _ := res.RowsAffected(); n > 0 {
				gone = append(gone, b)
			}
		}
		files = gone
		return nil
	})
	if err == nil {
		s.removeFiles(files)
	}
	return err
}
