// SPDX-License-Identifier: AGPL-3.0-or-later

package speech

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/azzzooiho/workbench/internal/store"
)

// NeedMemory is what must be free before a note gets its turn: the program
// uses about 0.95 GB, and the rest is left for others.
const NeedMemory = 1_400_000_000

// States of speech to text.
const (
	Off         = "off"
	Downloading = "downloading"
	Ready       = "ready"
	Failed      = "failed" // the download did not work; it can be tried again
)

// Status is what the settings page shows.
type Status struct {
	State      string `json:"state"`
	Error      string `json:"error"`  // disk_full, download or no_program
	Detail     string `json:"detail"` // technical, for Failed
	Done       int64  `json:"done"`   // bytes downloaded
	Total      int64  `json:"total"`
	Disk       int64  `json:"disk"` // bytes on disk once it is there
	FreeDisk   int64  `json:"freeDisk"`
	FreeMemory int64  `json:"freeMemory"`
	NeedMemory int64  `json:"needMemory"`
	Waiting    int    `json:"waiting"` // notes without their text yet
	Working    int64  `json:"working"` // the note being done now, or 0
	Tight      bool   `json:"tight"`   // waiting until other programs use less memory
}

// Engine does one note at a time.
type Engine struct {
	Store   *store.Store
	Program string // sherpa-onnx-offline
	Dir     string // where the model is kept
	Log     *slog.Logger

	memory func() int64 // bytes free, replaced in tests
	wake   chan struct{}
	mu     sync.Mutex
	state  string
	reason string
	detail string
	done   int64
	stop   context.CancelFunc // stops the download or the note being done
	note   int64
	tight  bool
}

const setting = "speech"

// Run works until ctx ends.
func (e *Engine) Run(ctx context.Context) {
	for ctx.Err() == nil {
		if !e.step(ctx) {
			select {
			case <-ctx.Done():
			case <-e.wake:
			case <-time.After(time.Minute):
			}
		}
	}
}

// New prepares the engine.
func New(st *store.Store, program string, log *slog.Logger) *Engine {
	return &Engine{Store: st, Program: program, Dir: filepath.Join(st.Dir, "speech"), Log: log,
		memory: freeMemory, wake: make(chan struct{}, 1), state: Off}
}

// Wake says that there may be something to do.
func (e *Engine) Wake() {
	select {
	case e.wake <- struct{}{}:
	default:
	}
}

func (e *Engine) set(f func()) { e.mu.Lock(); f(); e.mu.Unlock() }

func (e *Engine) isOn(ctx context.Context) bool {
	v, err := e.Store.Setting(ctx, setting)
	return err == nil && v == "on"
}

func (e *Engine) hasModel() bool { _, err := os.Stat(e.Dir); return err == nil }

// Turn switches speech to text on or off. Off also deletes the model.
func (e *Engine) Turn(ctx context.Context, on bool) error {
	v := "off"
	if on {
		v = "on"
	}
	if err := e.Store.SetSetting(ctx, setting, v); err != nil {
		return err
	}
	e.set(func() {
		e.reason, e.detail, e.done = "", "", 0
		if on {
			e.state = Downloading
			if e.hasModel() {
				e.state = Ready
			}
			return
		}
		e.state = Off
		if e.stop != nil {
			e.stop()
		}
	})
	e.Wake()
	return nil
}

// Status reports how things are.
func (e *Engine) Status(ctx context.Context) (Status, error) {
	n, err := e.Store.WaitingSpeech(ctx)
	e.mu.Lock()
	defer e.mu.Unlock()
	return Status{State: e.state, Error: e.reason, Detail: e.detail, Done: e.done, Total: DownloadSize, Disk: DiskSize,
		FreeDisk: freeDisk(e.Store.Dir), FreeMemory: e.memory(), NeedMemory: NeedMemory, Waiting: n, Working: e.note, Tight: e.tight}, err
}

func freeDisk(dir string) int64 {
	var st syscall.Statfs_t
	if syscall.Statfs(dir, &st) != nil {
		return 0
	}
	return int64(st.Bavail) * st.Bsize //nolint:gosec // no disk is that large
}

func freeMemory() int64 {
	b, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0
	}
	for line := range strings.Lines(string(b)) {
		if f := strings.Fields(line); len(f) > 1 && f[0] == "MemAvailable:" {
			kb, _ := strconv.ParseInt(f[1], 10, 64)
			return kb * 1024
		}
	}
	return 0
}

// step does one thing and reports whether there may be more to do.
func (e *Engine) step(ctx context.Context) bool {
	if !e.isOn(ctx) {
		e.set(func() { e.state, e.tight = Off, false })
		if e.hasModel() {
			if err := os.RemoveAll(e.Dir); err != nil {
				e.Log.Warn("the voice model could not be deleted", "error", err)
			}
		}
		return false
	}
	if _, err := os.Stat(e.Program); err != nil {
		e.set(func() { e.state, e.reason, e.detail = Failed, "no_program", err.Error() })
		return false
	}
	if !e.hasModel() {
		return e.download(ctx)
	}
	e.set(func() { e.state, e.reason, e.detail = Ready, "", "" })
	note, wav, err := e.Store.NextSpeech(ctx)
	if err != nil || note == 0 {
		e.set(func() { e.tight = false })
		return false
	}
	tight := e.memory() < NeedMemory
	e.set(func() { e.tight = tight })
	if tight {
		return false
	}
	ctx2, cancel := context.WithCancel(ctx)
	defer cancel()
	e.set(func() { e.note, e.stop = note, cancel })
	text, err := e.hear(ctx2, e.Store.Path(wav))
	e.set(func() { e.note, e.stop = 0, nil })
	if ctx2.Err() != nil { // stopped or switched off: the note keeps waiting
		return true
	}
	if err != nil {
		e.Log.Error("a recording could not be turned into text", "note", note, "error", err)
	}
	if err := e.Store.SpeechResult(ctx, note, wav, text, err != nil); err != nil {
		e.Log.Error("the text could not be saved", "note", note, "error", err)
		return false
	}
	return true
}

func (e *Engine) download(ctx context.Context) bool {
	var failed bool
	e.set(func() { failed = e.state == Failed })
	if failed { // until the owner presses the button again, or a restart
		return false
	}
	if freeDisk(e.Store.Dir) < DiskSize+1<<30 {
		e.set(func() { e.state, e.reason, e.detail = Failed, "disk_full", "" })
		return false
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	e.set(func() { e.state, e.done, e.stop = Downloading, 0, cancel })
	err := fetch(ctx, http.DefaultClient, modelURL, e.Dir, modelFiles, func(n int) { e.set(func() { e.done += int64(n) }) })
	stopped := ctx.Err() != nil
	e.set(func() {
		e.stop = nil
		if err != nil && !stopped {
			e.state, e.reason, e.detail = Failed, "download", err.Error()
		}
	})
	if err != nil && !stopped {
		e.Log.Warn("the voice model could not be downloaded", "error", err)
		return false
	}
	return true
}

// hear returns the text of a recording.
func (e *Engine) hear(ctx context.Context, wav string) (string, error) {
	pcm, err := readWAV(wav)
	if err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "workbench-speech-")
	if err != nil {
		return "", err
	}
	defer func() { _ = os.RemoveAll(dir) }()
	var heard []string
	for _, p := range pieces(pcm) {
		file := filepath.Join(dir, "piece.wav")
		if err := os.WriteFile(file, append(header(len(p)/2), p...), 0o600); err != nil {
			return "", err
		}
		text, err := e.run(ctx, file)
		if err != nil {
			return "", err
		}
		if text != "" {
			heard = append(heard, text)
		}
	}
	words, err := e.Store.Words(ctx)
	return fix(strings.Join(heard, " "), words), err
}

func (e *Engine) run(ctx context.Context, file string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	in := func(name string) string { return filepath.Join(e.Dir, name) }
	cmd := exec.CommandContext(ctx, e.Program, "--num-threads=2", "--model-type=nemo_transducer", "--tokens="+in("tokens.txt"), //nolint:gosec // our own program and files
		"--encoder="+in("encoder.int8.onnx"), "--decoder="+in("decoder.int8.onnx"), "--joiner="+in("joiner.int8.onnx"), file)
	var out, said bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &said
	cmd.Env = []string{}
	if err := cmd.Start(); err != nil {
		return "", err
	}
	// Other programs go first, and if memory runs out this one is ended.
	_ = syscall.Setpriority(syscall.PRIO_PROCESS, cmd.Process.Pid, 15)
	_ = os.WriteFile(fmt.Sprintf("/proc/%d/oom_score_adj", cmd.Process.Pid), []byte("900"), 0o600)
	if err := cmd.Wait(); err != nil {
		tail := said.String()
		return "", fmt.Errorf("%w: %s", err, tail[max(0, len(tail)-500):])
	}
	return parse(out.String())
}

// parse finds the text in what the program printed: a line of JSON.
func parse(out string) (string, error) {
	for line := range strings.Lines(out) {
		var v struct {
			Text *string `json:"text"`
		}
		if strings.HasPrefix(line, "{") && json.Unmarshal([]byte(line), &v) == nil && v.Text != nil {
			return strings.TrimSpace(*v.Text), nil
		}
	}
	return "", errors.New("the speech program gave no answer")
}
