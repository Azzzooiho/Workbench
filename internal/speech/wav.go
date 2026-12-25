// SPDX-License-Identifier: AGPL-3.0-or-later

// Package speech turns recordings into text on this machine. The work is done
// by sherpa-onnx, a separate program that ends after each piece, which gives
// its memory back.
package speech

import (
	"encoding/binary"
	"errors"
	"os"
)

const (
	rate = 16000 // samples in a second
	// Memory grows with the length of what the program hears at once: measured
	// 0.95 GB for 24 seconds and 3 GB for 3 minutes. So it gets short pieces.
	longest  = 20 * rate
	shortest = 12 * rate
	// MaxWAV is the size of the longest recording: one hour.
	MaxWAV = 44 + 2*rate*3600
)

var errWAV = errors.New("not a WAV file with 16-bit mono sound at 16 kHz")

func header(samples int) []byte {
	b := make([]byte, 0, 44)
	n := uint32(samples * 2) //nolint:gosec // at most MaxWAV
	b = append(b, "RIFF"...)
	b = binary.LittleEndian.AppendUint32(b, 36+n)
	b = append(b, "WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00"...)
	b = binary.LittleEndian.AppendUint32(b, rate)
	b = binary.LittleEndian.AppendUint32(b, rate*2)
	b = append(b, "\x02\x00\x10\x00data"...)
	return binary.LittleEndian.AppendUint32(b, n)
}

// CheckWAV refuses anything but the one kind of file the pages make.
func CheckWAV(path string) error {
	_, err := readWAV(path)
	return err
}

func readWAV(path string) ([]byte, error) {
	b, err := os.ReadFile(path) //nolint:gosec // our own numbered files
	if err != nil {
		return nil, err
	}
	if len(b) < 44 || len(b) > MaxWAV || len(b)%2 != 0 || string(b[:44]) != string(header((len(b)-44)/2)) {
		return nil, errWAV
	}
	return b[44:], nil
}

// pieces cuts sound into parts of at most 20 seconds, at the quietest moment,
// so that words stay whole.
func pieces(pcm []byte) [][]byte {
	const window = rate / 5
	loud := func(at int) (sum int) {
		for i := at; i < at+window; i++ {
			v := int(int16(binary.LittleEndian.Uint16(pcm[2*i:]))) //nolint:gosec // that is how samples are stored
			sum += max(v, -v)
		}
		return sum
	}
	var out [][]byte
	for len(pcm)/2 > longest {
		best, cut := -1, longest
		for at := shortest; at+window <= longest; at += window / 2 {
			if l := loud(at); best < 0 || l <= best {
				best, cut = l, at+window/2
			}
		}
		out = append(out, pcm[:2*cut])
		pcm = pcm[2*cut:]
	}
	if len(pcm) > 0 {
		out = append(out, pcm)
	}
	return out
}
