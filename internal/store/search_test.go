// SPDX-License-Identifier: AGPL-3.0-or-later

package store

import "testing"

func TestSearch(t *testing.T) {
	notes := []Note{
		{ID: 1, Text: "Les vis M3 étaient trop longues pour l'essieu avant.", ProjectName: "Lampe"},
		{ID: 2, Text: "Le bras de suspension décolle du plateau, 14 mm.", PartName: "Support moteur", ProjectName: "Lampe"},
		{ID: 3, Text: "Vis M4, cœur du plateau", ProjectName: "Étagère"},
	}
	for asked, want := range map[string][]int64{
		"essieu": {1}, "ESSIEUX": {1}, "etagere": {3}, "étagere plateau": {3},
		"m3": {1}, "m4": {3}, "supension": {2}, "suspenison": {2}, "susp": {2},
		"plteau": {2, 3}, "moteur": {2}, "coeur": {3}, "vis": {1, 3}, "vis plateau": {3}, "14": {2}, "15": nil,
		"hélicoptère": nil, "  ?! ": nil, "lampe": {1, 2},
	} {
		got := search(notes, asked)
		ok := len(got) == len(want)
		for i := range want {
			ok = ok && got[i].ID == want[i]
		}
		if !ok {
			t.Errorf("%q found %v, want %v", asked, got, want)
		}
	}
	// The exact word comes before the one with a mistake.
	if got := search([]Note{{ID: 1, Text: "la jambe"}, {ID: 2, Text: "la jante"}}, "jante"); got[0].ID != 2 || len(got) != 1 && len(got) != 2 {
		t.Error(got)
	}
}
