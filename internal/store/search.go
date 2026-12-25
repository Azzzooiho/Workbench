// SPDX-License-Identifier: AGPL-3.0-or-later

package store

import (
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// plainWords splits text into words without capitals or accents. Letters and
// numbers part ways at an apostrophe or a hyphen: "l'essieu" is "l", "essieu".
func plainWords(s string) []string {
	var b strings.Builder
	for _, r := range norm.NFKD.String(strings.ToLower(s)) {
		switch {
		case unicode.Is(unicode.Mn, r):
		case r == 'œ':
			b.WriteString("oe")
		case r == 'æ':
			b.WriteString("ae")
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		default:
			b.WriteByte(' ')
		}
	}
	return strings.Fields(b.String())
}

// distance counts the typing mistakes between two words: a letter wrong,
// missing, added, or two swapped. Above max it stops counting.
func distance(a, b []rune, max int) int {
	if len(a)-len(b) > max || len(b)-len(a) > max {
		return max + 1
	}
	before, last, row := make([]int, len(b)+1), make([]int, len(b)+1), make([]int, len(b)+1)
	for j := range last {
		last[j] = j
	}
	for i := 1; i <= len(a); i++ {
		row[0] = i
		for j := 1; j <= len(b); j++ {
			cost := 1
			if a[i-1] == b[j-1] {
				cost = 0
			}
			row[j] = min(last[j]+1, row[j-1]+1, last[j-1]+cost)
			if i > 1 && j > 1 && a[i-1] == b[j-2] && a[i-2] == b[j-1] {
				row[j] = min(row[j], before[j-2]+1)
			}
		}
		before, last, row = last, row, before
	}
	return last[len(b)]
}

// match says how well a word fits what was asked, from 0 (not) to 4 (the same).
func match(asked, word string) int {
	switch {
	case asked == word:
		return 4
	case strings.HasPrefix(word, asked):
		return 3
	}
	a, w := []rune(asked), []rune(word)
	if len(a) >= 4 && strings.Contains(word, asked) {
		return 2
	}
	// "M3" and "M4" are different screws: no guessing in short words or numbers.
	if len(a) < 4 || strings.ContainsFunc(asked, unicode.IsDigit) {
		return 0
	}
	allowed := 1
	if len(a) >= 8 {
		allowed = 2
	}
	if distance(a, w, allowed) <= allowed {
		return 1
	}
	// Half a word with a mistake in it: "suspanc" for "suspension".
	if len(w) > len(a) && distance(a, w[:len(a)], allowed) <= allowed {
		return 1
	}
	return 0
}

// search keeps the notes in which every word that was asked is found, in the
// text or in the name of the project or part. The best ones come first.
func search(notes []Note, words string) []Note {
	asked := plainWords(words)
	if len(asked) == 0 {
		return []Note{}
	}
	type hit struct {
		note  Note
		score int
	}
	var hits []hit
	for _, n := range notes {
		have := plainWords(n.Text + " " + n.PartName + " " + n.ProjectName)
		score := 0
		for _, a := range asked {
			best := 0
			for _, w := range have {
				best = max(best, match(a, w))
			}
			if best == 0 {
				score = 0
				break
			}
			score += best
		}
		if score > 0 {
			hits = append(hits, hit{n, score})
		}
	}
	slices.SortStableFunc(hits, func(a, b hit) int { return b.score - a.score })
	out := make([]Note, len(hits))
	for i, h := range hits {
		out[i] = h.note
	}
	return out
}
