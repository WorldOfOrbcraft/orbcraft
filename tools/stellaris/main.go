// Command stellaris extracts the technology catalogue from an installed game.
package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type block []any
type pair struct {
	key   string
	value any
}

var loc = regexp.MustCompile(`(?m)^[\t ]*([\w.-]+):\d*[\t ]*"([^"\n]*)"`)
var alias = regexp.MustCompile(`\$([\w.-]+)\$`)

func fields(b block) []pair {
	var out []pair
	for i := 1; i+1 < len(b); i++ {
		if sym, ok := b[i].(string); ok && sym == "=" {
			if key, ok := b[i-1].(string); ok {
				out = append(out, pair{key, b[i+1]})
			}
		}
	}
	return out
}

// nextToken returns a slice of the source and advances past comments and whitespace.
func nextToken(source string, pos *int) string {
	for *pos < len(source) {
		start := *pos
		ch := source[start]
		*pos++
		switch ch {
		case ' ', '\t', '\n', '\r', '\f', '\v':
			continue
		case '#':
			end := strings.IndexByte(source[*pos:], '\n')
			if end < 0 {
				*pos = len(source)
			} else {
				*pos += end + 1
			}
			continue
		case '{', '}', '=':
			return source[start:*pos]
		case '"':
			for *pos < len(source) {
				c := source[*pos]
				*pos++
				if c == '\\' && *pos < len(source) {
					*pos++
					continue
				}
				if c == '"' {
					break
				}
			}
		default:
			for *pos < len(source) && !strings.ContainsRune(" \t\n\r\f\v#{}=\"", rune(source[*pos])) {
				*pos++
			}
		}
		return source[start:*pos]
	}
	return ""
}
func parse(raw []byte) ([]pair, error) {
	stack := []block{nil}
	source := strings.TrimPrefix(string(raw), "\uFEFF")
	pos := 0
	for tok := nextToken(source, &pos); tok != ""; tok = nextToken(source, &pos) {
		n := len(stack) - 1
		switch tok {
		case "{":
			stack = append(stack, nil)
		case "}":
			if n == 0 {
				return nil, fmt.Errorf("unexpected closing brace")
			}
			stack[n-1] = append(stack[n-1], stack[n])
			stack = stack[:n]
		default:
			stack[n] = append(stack[n], strings.Trim(tok, "\""))
		}
	}
	if len(stack) != 1 {
		return nil, fmt.Errorf("unterminated block")
	}
	return fields(stack[0]), nil
}
func mapping(b block) map[string]any {
	m := map[string]any{}
	for _, p := range fields(b) {
		m[p.key] = p.value
	}
	return m
}
func str(v any) string { s, _ := v.(string); return s }
func list(v any) block { b, _ := v.(block); return b }
func resolve(v any, m map[string]any) any {
	if w, ok := m[str(v)]; ok {
		return w
	}
	return v
}

type unlock struct {
	Kind  string `json:"kind"`
	Key   string `json:"key"`
	Label string `json:"label"`
}
type tech struct {
	ID         string     `json:"id"`
	Area       string     `json:"area"`
	Tier       int        `json:"tier"`
	Category   string     `json:"category"`
	Cost       any        `json:"cost"`
	Required   []string   `json:"prerequisites"`
	Groups     [][]string `json:"prereq_alts"`
	File       string     `json:"sourceFile"`
	Rare       bool       `json:"rare"`
	Repeatable bool       `json:"repeatable"`
	Swaps      []string   `json:"swaps"`
	Unlocks    []unlock   `json:"unlocks"`
	English    string     `json:"name_en"`
	Name       string     `json:"name"`
}

func technology(key, path string, b block, vars map[string]any) (*tech, error) {
	d := mapping(b)
	if d["area"] == nil {
		return nil, nil
	}
	t := &tech{ID: key, Area: str(d["area"]), Category: "unknown", File: path, Rare: str(d["is_rare"]) == "yes", Repeatable: d["levels"] != nil && str(d["levels"]) != "1", Required: []string{}, Groups: [][]string{}, Swaps: []string{}, Unlocks: []unlock{}}
	if d["tier"] != nil {
		var err error
		t.Tier, err = strconv.Atoi(str(resolve(d["tier"], vars)))
		if err != nil {
			return nil, err
		}
	}
	if c := list(d["category"]); len(c) > 0 {
		t.Category = str(c[0])
	}
	cost := d["cost"]
	if cb, ok := cost.(block); ok {
		cost = mapping(cb)["factor"]
		if cost == nil {
			cost = "variable"
		}
	}
	t.Cost = resolve(cost, vars)
	if t.Cost == nil {
		t.Cost = 0
	} else if n, err := strconv.Atoi(str(t.Cost)); err == nil {
		t.Cost = n
	}
	for _, p := range fields(b) {
		switch p.key {
		case "technology_swap":
			if name := str(mapping(list(p.value))["name"]); name != "" {
				t.Swaps = append(t.Swaps, name)
			}
		case "prerequisites":
			v := list(p.value)
			for i := 0; i < len(v); i++ {
				if str(v[i]) == "OR" && i+2 < len(v) && str(v[i+1]) == "=" {
					var group []string
					for _, item := range list(v[i+2]) {
						group = append(group, str(item))
					}
					t.Groups = append(t.Groups, group)
					i += 2
				} else {
					t.Required = append(t.Required, str(v[i]))
				}
			}
		}
	}
	return t, nil
}
func visit(root, pattern string, recursive bool, cb func(string, []byte) error) error {
	if recursive {
		return filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			match, err := filepath.Match(pattern, d.Name())
			if err != nil || d.IsDir() || !match {
				return err
			}
			raw, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			return cb(path, raw)
		})
	}
	paths, err := filepath.Glob(filepath.Join(root, pattern))
	if err != nil {
		return err
	}
	for _, p := range paths {
		raw, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		if err := cb(p, raw); err != nil {
			return fmt.Errorf("%s: %w", p, err)
		}
	}
	return nil
}
func collect(root, output string) error {
	files := map[string][]byte{}
	var order []string
	add := func(path string, raw []byte) error {
		if old, ok := files[path]; ok {
			if string(old) != string(raw) {
				return fmt.Errorf("conflicting file %s", path)
			}
			return nil
		}
		files[path] = raw
		order = append(order, path)
		return nil
	}
	err := visit(filepath.Join(root, "common/technology"), "*.txt", false, func(path string, raw []byte) error { return add("common/technology/"+filepath.Base(path), raw) })
	if err != nil {
		return err
	}
	dlc := filepath.Join(root, "dlc")
	err = filepath.WalkDir(dlc, func(path string, d os.DirEntry, err error) error {
		if os.IsNotExist(err) && path == dlc {
			return nil
		}
		if err != nil {
			return err
		}
		if d.IsDir() || filepath.Ext(path) != ".zip" {
			return nil
		}
		z, err := zip.OpenReader(path)
		if err != nil {
			return err
		}
		defer z.Close()
		for _, f := range z.File {
			if filepath.ToSlash(filepath.Dir(f.Name)) != "common/technology" || filepath.Ext(f.Name) != ".txt" {
				continue
			}
			r, err := f.Open()
			if err != nil {
				return err
			}
			raw, err := io.ReadAll(r)
			r.Close()
			if err != nil {
				return err
			}
			if err := add(f.Name, raw); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	vars := map[string]any{}
	err = visit(filepath.Join(root, "common/scripted_variables"), "*.txt", false, func(_ string, raw []byte) error {
		ps, err := parse(raw)
		for _, p := range ps {
			if strings.HasPrefix(p.key, "@") {
				vars[p.key] = p.value
			}
		}
		return err
	})
	if err != nil {
		return err
	}
	records := []*tech{}
	byID := map[string]*tech{}
	hashes := map[string]string{}
	wanted := map[string]bool{}
	for _, path := range order {
		raw := files[path]
		hashes[path] = fmt.Sprintf("%x", sha256.Sum256(raw))
		local := map[string]any{}
		for k, v := range vars {
			local[k] = v
		}
		ps, err := parse(raw)
		if err != nil {
			return fmt.Errorf("%s: %w", path, err)
		}
		for _, p := range ps {
			if strings.HasPrefix(p.key, "@") {
				local[p.key] = p.value
				continue
			}
			t, err := technology(p.key, path, list(p.value), local)
			if err != nil {
				return fmt.Errorf("%s: %w", p.key, err)
			}
			if t == nil {
				continue
			}
			if byID[t.ID] != nil {
				return fmt.Errorf("duplicate technology %s", t.ID)
			}
			byID[t.ID] = t
			records = append(records, t)
			wanted[t.ID] = true
			for _, k := range t.Swaps {
				wanted[k] = true
			}
		}
	}
	if len(records) == 0 {
		return fmt.Errorf("no technology definitions in %s", root)
	}
	seen := map[[3]string]bool{}
	for _, kind := range []string{"buildings", "component_templates", "districts", "ship_sizes", "section_templates", "armies", "starbase_buildings", "starbase_modules", "megastructures", "edicts"} {
		err = visit(filepath.Join(root, "common", kind), "*.txt", false, func(_ string, raw []byte) error {
			ps, err := parse(raw)
			if err != nil {
				return err
			}
			for _, p := range ps {
				d := mapping(list(p.value))
				item := str(d["key"])
				if item == "" {
					item = p.key
				}
				for _, v := range list(d["prerequisites"]) {
					id := str(v)
					key := [3]string{id, kind, item}
					if t := byID[id]; t != nil && !seen[key] {
						seen[key] = true
						wanted[item] = true
						t.Unlocks = append(t.Unlocks, unlock{Kind: kind, Key: item})
					}
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	names := map[string]map[string]string{}
	for _, lang := range []string{"english", "simp_chinese"} {
		table := map[string]string{}
		var keys []string
		err = visit(filepath.Join(root, "localisation", lang), "*.yml", true, func(_ string, raw []byte) error {
			source := strings.TrimPrefix(string(raw), "\uFEFF")
			for len(source) > 0 {
				var line string
				line, source, _ = strings.Cut(source, "\n")
				key, _, ok := strings.Cut(strings.TrimLeft(line, " \t"), ":")
				if !ok || (!wanted[key] && !strings.HasPrefix(key, "tech_")) {
					continue
				}
				m := loc.FindStringSubmatch(line)
				if m == nil {
					continue
				}
				key = strings.Clone(key)
				if _, ok := table[key]; !ok {
					keys = append(keys, key)
				}
				table[key] = strings.Clone(m[2])
			}
			return nil
		})
		if err != nil {
			return err
		}
		for _, k := range keys {
			table[k] = alias.ReplaceAllStringFunc(table[k], func(ref string) string {
				if v, ok := table[ref[1:len(ref)-1]]; ok {
					return v
				}
				return ref
			})
		}
		names[lang] = table
	}
	label := func(k string) string {
		for _, lang := range []string{"simp_chinese", "english"} {
			if v, ok := names[lang][k]; ok {
				return v
			}
		}
		return k
	}
	for _, t := range records {
		t.Name = label(t.ID)
		t.English = t.ID
		if v, ok := names["english"][t.ID]; ok {
			t.English = v
		}
		for i, k := range t.Swaps {
			t.Swaps[i] = label(k)
		}
		sort.Slice(t.Unlocks, func(i, j int) bool {
			a, b := t.Unlocks[i], t.Unlocks[j]
			if a.Kind == b.Kind {
				return a.Key < b.Key
			}
			return a.Kind < b.Kind
		})
		for i := range t.Unlocks {
			t.Unlocks[i].Label = label(t.Unlocks[i].Key)
		}
	}
	raw, err := os.ReadFile(filepath.Join(root, "launcher-settings.json"))
	if err != nil {
		return err
	}
	var launcher struct{ Version string }
	if err = json.Unmarshal([]byte(strings.TrimPrefix(string(raw), "\uFEFF")), &launcher); err != nil {
		return err
	}
	payload, err := json.Marshal(map[string]any{"version": launcher.Version, "source": "Stellaris game definitions", "files": hashes, "techs": records})
	if err != nil {
		return err
	}
	return os.WriteFile(output, payload, 0644)
}
func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: stellaris GAME_DIR OUTPUT.json")
		os.Exit(2)
	}
	if err := collect(os.Args[1], os.Args[2]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
