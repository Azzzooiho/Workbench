// SPDX-License-Identifier: AGPL-3.0-or-later

package store

import (
	"bufio"
	"encoding/binary"
	"io"
	"math"
	"os"
)

// A view is the light copy of a model that the browser draws. The browser
// makes it on upload; the original stays as it is. Little endian:
//
//	"WBV1", points u32, indexes u32, corner 3 x f32, step f32,
//	points x 3 x u16 (position = corner + step x value, in millimetres),
//	2 bytes of padding when points is odd, indexes x u32
const viewHeader = 28

// CheckView refuses a view that a browser could not draw.
func CheckView(p string) error {
	f, err := os.Open(p) //nolint:gosec // our own numbered files
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	r := bufio.NewReaderSize(f, 1<<16)
	h := make([]byte, viewHeader)
	if _, err := io.ReadFull(r, h); err != nil || string(h[:4]) != "WBV1" {
		return ErrInvalid
	}
	points, idx := binary.LittleEndian.Uint32(h[4:]), binary.LittleEndian.Uint32(h[8:])
	for i := 12; i < viewHeader; i += 4 {
		if !finite(1e7, float64(math.Float32frombits(binary.LittleEndian.Uint32(h[i:])))) {
			return ErrInvalid
		}
	}
	skip := int64(points)*6 + int64(points%2)*2
	st, err := f.Stat()
	if err != nil {
		return err
	}
	if points == 0 || idx == 0 || idx%3 != 0 || st.Size() != viewHeader+skip+int64(idx)*4 {
		return ErrInvalid
	}
	if _, err := io.CopyN(io.Discard, r, skip); err != nil {
		return err
	}
	b := make([]byte, 4)
	for range idx {
		if _, err := io.ReadFull(r, b); err != nil {
			return err
		}
		if binary.LittleEndian.Uint32(b) >= points {
			return ErrInvalid
		}
	}
	return nil
}
