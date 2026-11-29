package main

import (
	"bytes"
	"testing"

	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

// Expected positions from the browser reader's fields() and bits().
func TestBrowserFilterCompatibility(t *testing.T) {
	for _, tt := range []struct {
		input     any
		positions []int
	}{
		{"  İΣ𐐀  ", []int{21665, 165072, 46335, 189742}},
		{"ΟΣ", []int{96920, 14013, 193250, 110343}},
		{1e-7, []int{85515, 144346, 203177, 262008}},
		{"😀", []int{65176, 181073, 34826, 150723}},
		{float64(0), []int{177557, 220740, 1779, 44962}},
		{nil, nil},
	} {
		got, want := make([]byte, filterBytes), make([]byte, filterBytes)
		addTerm(got, tt.input, cases.Lower(language.Und))
		for _, bit := range tt.positions {
			want[bit>>3] |= 1 << (bit & 7)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("unexpected bits for %v", tt.input)
		}
	}
}
