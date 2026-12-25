// SPDX-License-Identifier: AGPL-3.0-or-later

// Command workbench is the Workbench server and its few commands.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/azzzooiho/workbench/internal/auth"
	"github.com/azzzooiho/workbench/internal/release"
	"github.com/azzzooiho/workbench/internal/server"
	"github.com/azzzooiho/workbench/internal/speech"
	"github.com/azzzooiho/workbench/internal/store"
	"github.com/azzzooiho/workbench/internal/update"
	"github.com/azzzooiho/workbench/web"
)

// version is set when a release is built.
var version = "dev"

const usage = `Workbench: keep track of the things you make

Commands (run them with sudo):
  workbench setup-code       Show the one-time code for the first visit
  workbench reset-password   Forget the password; you choose a new one in the browser
  workbench backup [FILE]    Save everything into one file
  workbench restore FILE     Put a backup back; what is there now is set aside, not deleted
  workbench secure-address   Make the https address that phones need for the microphone
  workbench version          Show the version

The service itself runs "workbench serve".
`

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func dataDir() string { return env("WORKBENCH_DATA", "/var/lib/workbench") }

func setupToken() auth.SetupToken {
	return auth.SetupToken{Path: filepath.Join(dataDir(), "setup-code")}
}

func run(args []string) error {
	cmd := ""
	if len(args) > 0 {
		cmd, args = args[0], args[1:]
	}
	switch cmd {
	case "serve":
		return serve(args)
	case "setup-code":
		return setupCode()
	case "reset-password":
		return resetPassword()
	case "backup":
		return backup(args)
	case "restore":
		return restore(args)
	case "secure-address":
		return secureAddress()
	case "apply-update": // run by workbench-update.service
		return applyUpdate()
	case "version", "--version":
		fmt.Println(version)
		return nil
	case "", "help", "-h", "--help":
		fmt.Print(usage)
		return nil
	}
	fmt.Fprint(os.Stderr, usage)
	return fmt.Errorf("there is no command %q", cmd)
}

func serve(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	listen := fs.String("listen", env("WORKBENCH_LISTEN", ":7425"), "address and port (env WORKBENCH_LISTEN)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	st, err := store.Open(dataDir())
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()
	if pw, err := st.Setting(ctx, "password"); err != nil {
		return err
	} else if pw == "" {
		if _, err := setupToken().Ensure(); err != nil {
			return err
		}
	}
	hear := speech.New(st, env("WORKBENCH_SPEECH", "/usr/lib/workbench/sherpa-onnx-offline"), log)
	source, err := release.GitHub()
	if err != nil {
		return err
	}
	updates := &server.Updates{Store: st, Source: source, Version: version, Dir: env("WORKBENCH_UPDATE_DIR", update.DefaultDir), Log: log}
	s := &server.Server{Store: st, Speech: hear, Updates: updates, Setup: setupToken(), Web: web.Dist(), Version: version, Log: log}
	h := &http.Server{Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 64 << 10}
	l, err := (&net.ListenConfig{}).Listen(ctx, "tcp", *listen)
	if err != nil {
		return fmt.Errorf("could not open %s; is another program using this port? %w", *listen, err)
	}
	go s.Sweep(ctx)
	go updates.Run(ctx)
	heard := make(chan struct{})
	go func() { defer close(heard); hear.Run(ctx) }()
	defer func() { stop(); <-heard }() // before the database closes
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = h.Shutdown(c)
	}()
	log.Info("Workbench is running", "version", version, "address", l.Addr().String())
	if err := h.Serve(l); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// applyUpdate is the helper with administrator rights, see internal/update.
func applyUpdate() error {
	if os.Geteuid() != 0 {
		return errors.New("only the update service runs this. Press Update now in Settings instead")
	}
	source, err := release.GitHub()
	if err != nil {
		return err
	}
	h := &update.Helper{Dir: update.DefaultDir, Data: dataDir(), Source: source, Sys: update.Debian{Port: listenPort("/etc/default/workbench")},
		Log: slog.New(slog.NewTextHandler(os.Stderr, nil)), Patience: 90 * time.Second, Settle: 10 * time.Second, Every: time.Second}
	return h.Run(context.Background())
}

// asOwner gives up administrator rights and becomes the account that owns
// the data, so that no command leaves files behind the service cannot use.
func asOwner() error {
	st, err := os.Stat(dataDir())
	if errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("there is no data in %s yet. Is Workbench installed and started?", dataDir())
	}
	if err != nil {
		return err
	}
	o, ok := st.Sys().(*syscall.Stat_t)
	if !ok || int(o.Uid) == os.Geteuid() {
		return nil
	}
	if os.Geteuid() != 0 {
		return errors.New("this needs administrator rights. Put sudo in front of the command")
	}
	return errors.Join(syscall.Setgroups(nil), syscall.Setgid(int(o.Gid)), syscall.Setuid(int(o.Uid)))
}

func setupCode() error {
	if err := asOwner(); err != nil {
		return err
	}
	code, err := setupToken().Read()
	if errors.Is(err, os.ErrNotExist) {
		return errors.New("there is no setup code: you already chose a password. Forgot it? Run: sudo workbench reset-password")
	}
	if err != nil {
		return err
	}
	fmt.Println(code)
	return nil
}

func resetPassword() error {
	if err := asOwner(); err != nil {
		return err
	}
	st, err := store.Open(dataDir())
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()
	code, err := setupToken().Ensure()
	if err != nil {
		return err
	}
	if _, err := st.DB.Exec("DELETE FROM settings WHERE key='password'; DELETE FROM sessions"); err != nil {
		return err
	}
	fmt.Printf("The password is forgotten and every device is signed out. Your projects are untouched.\n\nOpen Workbench in your browser and choose a new password with this code:\n\n  %s\n", code)
	return nil
}

func backup(args []string) error {
	name := "workbench-backup-" + time.Now().Format("2006-01-02-1504") + ".zip"
	if len(args) > 0 {
		name = args[0]
	}
	name, err := filepath.Abs(name)
	if err != nil {
		return err
	}
	// Opened with the rights of the person who asked, before giving them up.
	f, err := os.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600) //nolint:gosec // the person chose the name
	if errors.Is(err, os.ErrExist) {
		return fmt.Errorf("%s already exists. Choose another name, so nothing is overwritten", name)
	}
	if err != nil {
		return err
	}
	giveBack(f)
	if err := asOwner(); err != nil {
		_ = os.Remove(name) //nolint:gosec // made a moment ago, with the name the person chose
		return err
	}
	st, err := store.Open(dataDir())
	if err == nil {
		err = errors.Join(st.Backup(context.Background(), f), f.Sync(), st.Close())
	}
	size, serr := f.Seek(0, io.SeekEnd)
	if err = errors.Join(err, serr, f.Close()); err != nil {
		return fmt.Errorf("the backup is not complete, do not use %s: %w", name, err)
	}
	fmt.Printf("Backup saved: %s (%.1f MB)\nCopy it to another device. A backup on the same machine is lost together with it.\n", name, float64(size)/1e6)
	return nil
}

// giveBack makes the file belong to the person behind sudo.
func giveBack(f *os.File) {
	var uid, gid int
	if n, _ := fmt.Sscan(os.Getenv("SUDO_UID")+" "+os.Getenv("SUDO_GID"), &uid, &gid); n == 2 && os.Geteuid() == 0 {
		_ = f.Chown(uid, gid)
	}
}

func service(action string) error {
	if env("WORKBENCH_DATA", "") != "" { // a test folder, not the installed service
		return nil
	}
	out, err := exec.CommandContext(context.Background(), "systemctl", action, "workbench.service").CombinedOutput() //nolint:gosec // action is a constant
	if err != nil {
		return fmt.Errorf("could not %s Workbench: %s", action, strings.TrimSpace(string(out)))
	}
	return nil
}

func restore(args []string) (err error) {
	fs := flag.NewFlagSet("restore", flag.ContinueOnError)
	yes := fs.Bool("yes", false, "do not ask")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() != 1 {
		return errors.New("say which file: sudo workbench restore FILE")
	}
	dir := dataDir()
	st, err := os.Stat(dir)
	if err != nil {
		return fmt.Errorf("there is no data folder %s. Install Workbench first", dir)
	}
	if os.Geteuid() != 0 && env("WORKBENCH_DATA", "") == "" {
		return errors.New("this needs administrator rights. Put sudo in front of the command")
	}
	stamp := time.Now().Format("2006-01-02-150405")
	fresh := filepath.Join(dir, "restoring-"+stamp)
	if err := os.Mkdir(fresh, 0o750); err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(fresh) }()
	fmt.Println("Checking the backup...")
	n, err := store.Unpack(context.Background(), fs.Arg(0), fresh)
	if errors.Is(err, store.ErrNotOurs) {
		return fmt.Errorf("%s is not a Workbench backup. Nothing was changed", fs.Arg(0))
	}
	if err != nil {
		return fmt.Errorf("this backup cannot be used, and nothing was changed: %w", err)
	}
	aside := filepath.Join(dir, "before-restore-"+stamp)
	fmt.Printf("The backup is whole and holds %d project(s).\nIt replaces everything in Workbench. What is there now moves to %s.\n", n, aside)
	if !*yes {
		fmt.Print("Type yes to continue: ")
		line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
		if strings.ToLower(strings.TrimSpace(line)) != "yes" {
			return errors.New("stopped. Nothing was changed")
		}
	}
	if o, ok := st.Sys().(*syscall.Stat_t); ok && os.Geteuid() == 0 {
		if err := filepath.WalkDir(fresh, func(p string, _ os.DirEntry, err error) error {
			return errors.Join(err, os.Lchown(p, int(o.Uid), int(o.Gid))) //nolint:gosec // a folder made just now, which only root can write in
		}); err != nil {
			return err
		}
	}
	if err := service("stop"); err != nil {
		return err
	}
	defer func() { err = errors.Join(err, service("start")) }()
	if err := os.Mkdir(aside, 0o750); err != nil {
		return err
	}
	names := []string{store.DBName, store.DBName + "-wal", store.DBName + "-shm", "files", "setup-code"}
	for i, name := range names {
		if err := os.Rename(filepath.Join(dir, name), filepath.Join(aside, name)); err != nil && !errors.Is(err, os.ErrNotExist) {
			for _, back := range names[:i] {
				_ = os.Rename(filepath.Join(aside, back), filepath.Join(dir, back))
			}
			return fmt.Errorf("nothing was changed: %w", err)
		}
	}
	for _, name := range []string{"files", store.DBName} {
		if err := os.Rename(filepath.Join(fresh, name), filepath.Join(dir, name)); err != nil {
			return fmt.Errorf("the restore stopped halfway; your earlier data is safe in %s: %w", aside, err)
		}
	}
	fmt.Println("Done. Sign in with the password from the time of the backup.")
	return nil
}
