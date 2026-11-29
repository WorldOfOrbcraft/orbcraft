// Build the static Solar inventory using the search filter format in search.mjs.
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"unicode/utf16"

	"golang.org/x/text/cases"
	"golang.org/x/text/language"
)

const filterBytes = 32768

type shard struct {
	File   string
	Count  int
	SHA256 string
}
type manifest struct {
	TotalRecords int
	Shards       []shard
}
type record struct {
	ID, Designation, Name, NaifID any
	Aliases                       any
}

// Match ECMAScript trim, default case conversion, Number formatting and
// charCodeAt. The static browser reader hashes UTF-16 code units.
func addTerm(filter []byte, value any, lower cases.Caser) {
	var term string
	switch v := value.(type) {
	case string:
		term = v
	case float64:
		if v == 0 {
			term = "0"
		} else {
			number, _ := json.Marshal(v)
			term = string(number)
		}
	default:
		return
	}
	term = lower.String(strings.Trim(term, "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"))
	a, b := uint32(5381), uint32(2166136261)
	for _, unit := range utf16.Encode([]rune(term)) {
		a = a*33 ^ uint32(unit)
		b = (b ^ uint32(unit)) * 16777619
	}
	for i := uint32(0); i < 4; i++ {
		bit := (a + i*(b|1)) & (filterBytes*8 - 1)
		filter[bit>>3] |= 1 << (bit & 7)
	}
}

func process(source, stage string, part shard, filter []byte) error {
	data, err := os.ReadFile(filepath.Join(source, part.File))
	if err != nil {
		return err
	}
	digest := sha256.Sum256(data)
	if hex.EncodeToString(digest[:]) != part.SHA256 {
		return errors.New("SHA-256 mismatch")
	}
	zipped, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return err
	}
	defer zipped.Close()
	rows := bufio.NewReader(zipped)
	lower := cases.Lower(language.Und)
	count := 0
	for {
		line, readErr := rows.ReadBytes('\n')
		if readErr != nil && readErr != io.EOF {
			return readErr
		}
		if len(line) > 0 {
			var row record
			if err := json.Unmarshal(line, &row); err != nil {
				return fmt.Errorf("row %d: %w", count+1, err)
			}
			for _, v := range []any{row.ID, row.Designation, row.Name, row.NaifID} {
				addTerm(filter, v, lower)
			}
			aliases, _ := row.Aliases.([]any)
			for _, v := range aliases {
				addTerm(filter, v, lower)
			}
			count++
		}
		if readErr == io.EOF {
			break
		}
	}
	if count != part.Count {
		return fmt.Errorf("expected %d rows, got %d", part.Count, count)
	}
	return os.WriteFile(filepath.Join(stage, part.File), data, 0644)
}

type snapshotPointer struct {
	Directory string `json:"directory"`
}

func resolveSource(root string) (string, error) {
	raw, err := os.ReadFile(filepath.Join(root, "current.json"))
	if errors.Is(err, os.ErrNotExist) {
		return root, nil
	} // Upstream Solar's flat inventory.
	if err != nil {
		return "", err
	}
	var pointer snapshotPointer
	if err := json.Unmarshal(raw, &pointer); err != nil {
		return "", err
	}
	if !filepath.IsLocal(pointer.Directory) {
		return "", fmt.Errorf("invalid snapshot directory %q", pointer.Directory)
	}
	return filepath.Join(root, pointer.Directory), nil
}

func bundle(source, target string) error {
	source, err := resolveSource(source)
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(filepath.Join(source, "manifest.json"))
	if err != nil {
		return err
	}
	var m manifest
	if err = json.Unmarshal(raw, &m); err != nil {
		return err
	}
	seen := map[string]bool{"manifest.json": true, "filters.bgz": true}
	total := 0
	for _, s := range m.Shards {
		if !filepath.IsLocal(s.File) || filepath.Base(s.File) != s.File || seen[s.File] {
			return fmt.Errorf("invalid shard name %q", s.File)
		}
		seen[s.File] = true
		total += s.Count
	}
	if total != m.TotalRecords {
		return errors.New("manifest row count mismatch")
	}
	if err = os.MkdirAll(target, 0755); err != nil {
		return err
	}
	stage, err := os.MkdirTemp(target, ".bundle-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	filters := make([]byte, len(m.Shards)*filterBytes)
	jobs := make(chan int)
	failures := make([]error, len(m.Shards))
	var workers sync.WaitGroup
	for range min(runtime.GOMAXPROCS(0), 4, len(m.Shards)) {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for i := range jobs {
				failures[i] = process(source, stage, m.Shards[i], filters[i*filterBytes:(i+1)*filterBytes])
			}
		}()
	}
	for i := range m.Shards {
		jobs <- i
	}
	close(jobs)
	workers.Wait()
	for i, err := range failures {
		if err != nil {
			return fmt.Errorf("%s: %w", m.Shards[i].File, err)
		}
	}
	var packed bytes.Buffer
	zip := gzip.NewWriter(&packed)
	if _, err = zip.Write(filters); err != nil {
		return err
	}
	if err = zip.Close(); err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(stage, "filters.bgz"), packed.Bytes(), 0644); err != nil {
		return err
	}
	if err = os.WriteFile(filepath.Join(stage, "manifest.json"), raw, 0644); err != nil {
		return err
	}
	// Readers pin one immutable directory for the lifetime of a session.
	// Include the search index in the version so a new index can accompany
	// the same upstream manifest without overwriting an active reader.
	version := fmt.Sprintf("%x-%x", sha256.Sum256(raw), sha256.Sum256(filters))
	versions := filepath.Join(target, "versions")
	if err := os.MkdirAll(versions, 0755); err != nil {
		return err
	}
	published := filepath.Join(versions, version)
	if err := os.Rename(stage, published); err != nil {
		// A concurrent or previous successful build can own this generation.
		existing, readErr := os.ReadFile(filepath.Join(published, "manifest.json"))
		if readErr != nil || !bytes.Equal(existing, raw) {
			return err
		}
	}
	if err := publishCurrent(target, version); err != nil {
		return err
	}
	fmt.Printf("%d records bundled\n", total)
	return nil
}

func publishCurrent(target, version string) error {
	data, err := json.Marshal(snapshotPointer{"versions/" + version})
	if err != nil {
		return err
	}
	pointer, err := os.CreateTemp(target, ".current-")
	if err != nil {
		return err
	}
	defer os.Remove(pointer.Name())
	if _, err = pointer.Write(append(data, '\n')); err != nil {
		pointer.Close()
		return err
	}
	if err = pointer.Chmod(0644); err != nil {
		pointer.Close()
		return err
	}
	if err = pointer.Close(); err != nil {
		return err
	}
	return os.Rename(pointer.Name(), filepath.Join(target, "current.json"))
}

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: solar-inventory SOURCE_DIR OUTPUT_DIR")
		os.Exit(2)
	}
	if err := bundle(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
