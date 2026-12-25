// SPDX-License-Identifier: AGPL-3.0-or-later

package speech

import (
	"regexp"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/azzzooiho/workbench/internal/store"
)

// fix replaces what the program usually mishears by the owner's own words.
// Only whole words, and the longest first.
func fix(text string, words []store.Word) string {
	if len(words) == 0 {
		return text
	}
	words = slices.Clone(words)
	slices.SortStableFunc(words, func(a, b store.Word) int { return len(b.Heard) - len(a.Heard) })
	meant := map[string]string{}
	var any []string
	for _, w := range words {
		meant[strings.ToLower(w.Heard)] = w.Meant
		any = append(any, strings.ReplaceAll(regexp.QuoteMeta(w.Heard), " ", `\s+`))
	}
	re := regexp.MustCompile("(?i)" + strings.Join(any, "|"))
	var b strings.Builder
	for text != "" {
		at := re.FindStringIndex(text)
		if at == nil {
			break
		}
		before, _ := utf8.DecodeLastRuneInString(text[:at[0]])
		if b.Len() > 0 && at[0] == 0 {
			before, _ = utf8.DecodeLastRuneInString(b.String())
		}
		after, _ := utf8.DecodeRuneInString(text[at[1]:])
		if inWord(before) || inWord(after) {
			_, n := utf8.DecodeRuneInString(text[at[0]:])
			b.WriteString(text[:at[0]+n])
			text = text[at[0]+n:]
			continue
		}
		b.WriteString(text[:at[0]])
		b.WriteString(meant[strings.ToLower(strings.Join(strings.Fields(text[at[0]:at[1]]), " "))])
		text = text[at[1]:]
	}
	return b.String() + text
}

func inWord(r rune) bool { return r != utf8.RuneError && (unicode.IsLetter(r) || unicode.IsDigit(r)) }
