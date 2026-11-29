package main

import (
	"reflect"
	"testing"
)

func TestParseQuotedAndCommentedDelimiters(t *testing.T) {
	source := `# ignored = { opening
 name = "a # {} = \"quoted\" value" # ignored = }
 group = { key = 天体 key = other } # trailing comment`
	got, err := parse([]byte(source))
	if err != nil {
		t.Fatal(err)
	}
	want := []pair{{"name", `a # {} = \"quoted\" value`}, {"group", block{"key", "=", "天体", "key", "=", "other"}}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("parsed %#v, want %#v", got, want)
	}
}
