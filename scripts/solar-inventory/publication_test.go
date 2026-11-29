package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestPublishPinsGenerationsAndPreservesPointerOnFailure(t *testing.T) {
	source, target := t.TempDir(), t.TempDir()
	write := func(name string, data []byte) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(source, name), data, 0644); err != nil {
			t.Fatal(err)
		}
	}
	fixture := func(id string) []byte {
		var data bytes.Buffer
		w := gzip.NewWriter(&data)
		fmt.Fprintf(w, "{\"id\":%q}\n", id)
		if err := w.Close(); err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(manifest{TotalRecords: 1, Shards: []shard{{File: "rows.bgz", Count: 1, SHA256: fmt.Sprintf("%x", sha256.Sum256(data.Bytes()))}}})
		if err != nil {
			t.Fatal(err)
		}
		write("manifest.json", raw)
		write("rows.bgz", data.Bytes())
		return data.Bytes()
	}
	selected := func() string {
		t.Helper()
		raw, err := os.ReadFile(filepath.Join(target, "current.json"))
		if err != nil {
			t.Fatal(err)
		}
		var pointer struct{ Directory string }
		if err = json.Unmarshal(raw, &pointer); err != nil {
			t.Fatal(err)
		}
		return pointer.Directory
	}
	publish := func() {
		t.Helper()
		if err := bundle(source, target); err != nil {
			t.Fatal(err)
		}
	}
	first := fixture("old")
	publish()
	old := selected()
	second := fixture("new")
	write("rows.bgz", []byte("incomplete"))
	if bundle(source, target) == nil || selected() != old {
		t.Fatal("failed build changed published pointer")
	}
	write("rows.bgz", second)
	publish()
	next := selected()
	if next == old {
		t.Fatal("generation did not advance")
	}
	publish()
	if selected() != next {
		t.Fatal("retry changed the generation")
	}
	for version, want := range map[string][]byte{old: first, next: second} {
		got, err := os.ReadFile(filepath.Join(target, version, "rows.bgz"))
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("generation %s changed: %v", version, err)
		}
	}
}
