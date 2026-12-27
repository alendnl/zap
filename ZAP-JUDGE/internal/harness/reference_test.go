package harness

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"slices"
	"strings"
	"testing"
)

// The files in testdata hold what the first executor does.
//
//go:embed testdata/wrap.jsonl testdata/match.json testdata/runs.jsonl.gz
var reference embed.FS

// readReference reads one of these files, or the one that the variable names. That one can
// hold many more cases; testdata/reference.py makes it.
func readReference[T any](t *testing.T, variable, file string) (items []T) {
	t.Helper()
	data, err := reference.ReadFile("testdata/" + file)
	if path := os.Getenv(variable); path != "" {
		data, err = os.ReadFile(path)
	}
	if err != nil {
		t.Fatal(err)
	}
	if bytes.HasPrefix(data, []byte{0x1f, 0x8b}) {
		unpacked, err := gzip.NewReader(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if data, err = io.ReadAll(unpacked); err != nil {
			t.Fatal(err)
		}
	}
	for line := range bytes.Lines(data) {
		var item T
		if err := json.Unmarshal(line, &item); err != nil {
			t.Fatal(err)
		}
		items = append(items, item)
	}
	if len(items) == 0 {
		t.Fatal("no cases")
	}
	return items
}

func digest(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:8])
}

func TestSameProgramAsReference(t *testing.T) {
	var fast, slow, asBefore, fixed, unsupported, failures int
	cases := readReference[struct {
		Language string   `json:"l"`
		Source   string   `json:"s"`
		Schema   *Schema  `json:"schema"`
		Now      string   `json:"now"`   // the first executor's program
		Fixed    []string `json:"fixed"` // the program if a comment or a longer name does not count as code
		Sure     bool     `json:"sure"`  // it must be the fixed one
	}](t, "ZAP_WRAP_CASES", "wrap.jsonl")
	for _, c := range cases {
		got := "error"
		code, err := Wrap(c.Language, c.Source, c.Schema)
		if err == nil {
			text := code.Source
			if c.Language == "cpp" && text != c.Source {
				var ok bool
				if text, ok = strings.CutPrefix(text, fastHeader); ok {
					fast++
				} else {
					slow++
				}
			}
			got = digest(text)
		} else if !errors.Is(err, ErrUnsupportedType) {
			t.Fatal(err)
		}
		switch {
		case slices.Contains(c.Fixed, got):
			fixed++
			if out := os.Getenv("ZAP_FIXED_OUT"); out != "" && !c.Sure {
				f, _ := os.OpenFile(out, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
				json.NewEncoder(f).Encode([]string{c.Language, c.Source})
				f.Close()
			}
		case got == c.Now && !c.Sure:
			asBefore++
			if got == "error" {
				unsupported++
			}
		default:
			if failures++; failures <= 10 {
				t.Errorf("%s, schema %+v\n%q\ngives another program", c.Language, c.Schema, c.Source)
			}
		}
	}
	t.Logf("%d cases: %d as before (%d of them types the language does not support), %d fixed on purpose, %d wrong; C++ header fast %d, slow %d",
		len(cases), asBefore, unsupported, fixed, failures, fast, slow)
}

func TestSameVerdictAsReference(t *testing.T) {
	table := readReference[struct {
		Texts, Normalized           []string
		EXACT, UNORDERED, FLOAT_1E6 []string
	}](t, "", "match.json")[0]
	for i, a := range table.Texts {
		if got := Normalize(a); got != table.Normalized[i] {
			t.Errorf("Normalize(%q) = %q, not %q", a, got, table.Normalized[i])
		}
		for j, b := range table.Texts {
			for mode, rows := range map[string][]string{"EXACT": table.EXACT, "UNORDERED": table.UNORDERED, "FLOAT_1E6": table.FLOAT_1E6} {
				want := rows[i][j] == '1' || rows[i][j] == '!' && strip(a) == strip(b)
				if got := Match(a, b, mode); got != want {
					t.Errorf("%s %.80q %.80q: %v", mode, a, b, got)
				}
			}
		}
	}
}

func TestSameVerdictAsReferenceWide(t *testing.T) {
	if os.Getenv("ZAP_MATCH_CASES") == "" {
		t.Skip("ZAP_MATCH_CASES is not set")
	}
	equal, crashed, failures := 0, 0, 0
	cases := readReference[struct {
		Actual     string `json:"a"`
		Expected   string `json:"e"`
		Mode       string `json:"m"`
		Verdict    any    `json:"v"`
		Normalized string `json:"n"`
	}](t, "ZAP_MATCH_CASES", "")
	for _, c := range cases {
		want, ok := c.Verdict.(bool)
		if !ok { // the first executor crashed
			crashed++
			want = strip(c.Actual) == strip(c.Expected)
		}
		if want {
			equal++
		}
		if got := Match(c.Actual, c.Expected, c.Mode); got != want || Normalize(c.Actual) != c.Normalized {
			if failures++; failures <= 10 {
				t.Errorf("%s %q %q: got %v, want %v", c.Mode, c.Actual, c.Expected, got, c.Verdict)
			}
		}
	}
	t.Logf("%d pairs, %d equal, %d where the first executor crashed, %d wrong", len(cases), equal, crashed, failures)
}
