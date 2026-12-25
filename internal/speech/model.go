// SPDX-License-Identifier: AGPL-3.0-or-later

package speech

import (
	"archive/tar"
	"compress/bzip2"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"time"
)

// The voice model: NVIDIA's Parakeet TDT 0.6b v3 (CC BY 4.0), prepared by the
// sherpa-onnx project. It knows 25 European languages.
const (
	modelURL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2"
	// DownloadSize is what has to be downloaded, DiskSize what it takes.
	DownloadSize = 488140948
	DiskSize     = 671647718
)

// Every file must be exactly the one that was tested.
var modelFiles = map[string]string{ //nolint:gosec // checksums
	"tokens.txt":           "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
	"encoder.int8.onnx":    "d3b34b1c10a55f1346d8d7d9ab20e162ecda65dc128c3eb46cc80580d5e126ec",
	"encoder.int8.weights": "20ae5418d9d0a91e0ebe711d1c308dc01b63995aa7e46da42ab2b4e53106e98f",
	"decoder.int8.onnx":    "0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5",
	"joiner.int8.onnx":     "cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98",
	"ort.config":           "50e7833bd35c72db4196a611dfa432ad0446a7c2fa06dbaa93b6d4ae2c864b14",
}

var errModel = errors.New("the download is not the file that was expected")

type counter struct {
	r    io.Reader
	add  func(int)
	tick func()
}

func (c *counter) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.add(n)
	c.tick()
	return n, err
}

// fetch downloads the model into dir, completely or not at all.
func fetch(ctx context.Context, client *http.Client, url, dir string, want map[string]string, progress func(int)) error {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	stuck := time.AfterFunc(time.Minute, func() { cancel(errors.New("the download stood still for a minute")) })
	defer stuck.Stop()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("the download answered %s", res.Status)
	}
	tmp := dir + ".new"
	if err := errors.Join(os.RemoveAll(tmp), os.MkdirAll(tmp, 0o750)); err != nil {
		return err
	}
	defer func() { _ = os.RemoveAll(tmp) }()
	body := &counter{res.Body, progress, func() { stuck.Reset(time.Minute) }}
	t := tar.NewReader(bzip2.NewReader(body))
	for found := 0; found < len(want); {
		h, err := t.Next()
		if errors.Is(err, io.EOF) {
			return errModel
		}
		if err != nil {
			return errors.Join(err, context.Cause(ctx))
		}
		name := path.Base(h.Name)
		sum := want[name]
		if sum == "" || h.Typeflag != tar.TypeReg {
			continue
		}
		f, err := os.OpenFile(filepath.Join(tmp, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640) //nolint:gosec // the name is one of ours
		if err != nil {
			return err
		}
		hash := sha256.New()
		_, err = io.Copy(io.MultiWriter(f, hash), io.LimitReader(t, 1<<30))
		if err := errors.Join(err, f.Sync(), f.Close(), context.Cause(ctx)); err != nil {
			return err
		}
		if hex.EncodeToString(hash.Sum(nil)) != sum {
			return errModel
		}
		found++
	}
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	return os.Rename(tmp, dir)
}
