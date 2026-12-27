package harness

import (
	"errors"
	"math"
	"math/big"
	"slices"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// JSON and numbers the way Python's json module, float() and == treat them. The
// differences from encoding/json matter for marks: NaN and Infinity are accepted, whole
// numbers have no size limit and stay apart from floats, and true equals 1.
//
// A value is nil, bool, *big.Int, int64, float64, string, []any or map[string]any. A
// whole number is a *big.Int only if it does not fit in an int64. Half of a surrogate
// pair, which Go strings cannot hold, is kept as its three bytes.

const (
	maxDepth  = 9000 // Python gives up at a similar depth
	maxDigits = 4300 // of a whole number; Python's limit
)

type parser struct {
	in    string
	at    int
	depth int
}

var errJSON = errors.New("not JSON")

func parseJSON(text string) (value any, ok bool) {
	p := &parser{in: text}
	p.space()
	value, err := p.value()
	p.space()
	return value, err == nil && p.at == len(p.in)
}

func (p *parser) space() {
	for p.at < len(p.in) && strings.IndexByte(" \t\n\r", p.in[p.at]) >= 0 {
		p.at++
	}
}

func (p *parser) take(text string) bool {
	if !strings.HasPrefix(p.in[p.at:], text) {
		return false
	}
	p.at += len(text)
	return true
}

var constants = []struct {
	text  string
	value any
}{
	{"null", nil}, {"true", true}, {"false", false},
	{"NaN", math.NaN()}, {"Infinity", math.Inf(1)}, {"-Infinity", math.Inf(-1)},
}

func (p *parser) value() (any, error) {
	if p.depth++; p.depth > maxDepth {
		return nil, errJSON
	}
	defer func() { p.depth-- }()
	switch {
	case p.take("["):
		return p.list()
	case p.take("{"):
		return p.object()
	case p.take(`"`):
		return p.text()
	}
	for _, c := range constants {
		if p.take(c.text) {
			return c.value, nil
		}
	}
	return p.number()
}

func (p *parser) list() (any, error) {
	list := []any{}
	if p.space(); p.take("]") {
		return list, nil
	}
	for {
		p.space()
		value, err := p.value()
		if err != nil {
			return nil, err
		}
		list = append(list, value)
		if p.space(); p.take("]") {
			return list, nil
		}
		if !p.take(",") {
			return nil, errJSON
		}
	}
}

func (p *parser) object() (any, error) {
	object := map[string]any{}
	if p.space(); p.take("}") {
		return object, nil
	}
	for {
		if p.space(); !p.take(`"`) {
			return nil, errJSON
		}
		key, err := p.text()
		if err != nil {
			return nil, err
		}
		if p.space(); !p.take(":") {
			return nil, errJSON
		}
		p.space()
		value, err := p.value()
		if err != nil {
			return nil, err
		}
		object[key.(string)] = value
		if p.space(); p.take("}") {
			return object, nil
		}
		if !p.take(",") {
			return nil, errJSON
		}
	}
}

var escapes = map[byte]byte{'"': '"', '\\': '\\', '/': '/', 'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t'}

// text reads the rest of a string, after the opening quote.
func (p *parser) text() (any, error) {
	var out []byte
	for p.at < len(p.in) {
		c := p.in[p.at]
		p.at++
		switch {
		case c == '"':
			return string(out), nil
		case c < ' ':
			return nil, errJSON
		case c != '\\':
			out = append(out, c)
		case p.at == len(p.in):
			return nil, errJSON
		case p.in[p.at] == 'u':
			p.at++
			r, ok := p.hex()
			if !ok {
				return nil, errJSON
			}
			if r >= 0xd800 && r < 0xdc00 && strings.HasPrefix(p.in[p.at:], `\u`) {
				back := p.at
				p.at += 2
				low, ok := p.hex()
				if pair := utf16.DecodeRune(r, low); ok && pair != utf8.RuneError {
					r = pair
				} else {
					p.at = back
				}
			}
			out = appendRune(out, r)
		default:
			e, ok := escapes[p.in[p.at]]
			if !ok {
				return nil, errJSON
			}
			out = append(out, e)
			p.at++
		}
	}
	return nil, errJSON
}

func (p *parser) hex() (rune, bool) {
	if p.at+4 > len(p.in) {
		return 0, false
	}
	var r rune
	for _, c := range []byte(p.in[p.at : p.at+4]) {
		digit := strings.IndexByte("0123456789abcdef", c|0x20)
		if digit < 0 || c < '0' {
			return 0, false
		}
		r = r<<4 | rune(digit)
	}
	p.at += 4
	return r, true
}

func appendRune(out []byte, r rune) []byte {
	if utf16.IsSurrogate(r) {
		return append(out, 0xe0|byte(r>>12), 0x80|byte(r>>6)&0xbf, 0x80|byte(r)&0xbf)
	}
	return utf8.AppendRune(out, r)
}

func (p *parser) number() (any, error) {
	start := p.at
	p.take("-")
	if first := p.at; !p.take("0") && p.digits() == 0 || p.at == first {
		return nil, errJSON
	}
	whole := p.at
	if back := p.at; p.take(".") && p.digits() == 0 {
		p.at = back
	}
	if back := p.at; p.take("e") || p.take("E") {
		if !p.take("+") {
			p.take("-")
		}
		if p.digits() == 0 {
			p.at = back
		}
	}
	text := p.in[start:p.at]
	if p.at > whole {
		f, _ := strconv.ParseFloat(text, 64) // too large becomes infinity, as in Python
		return f, nil
	}
	if n, err := strconv.ParseInt(text, 10, 64); err == nil {
		return n, nil
	}
	if len(strings.TrimPrefix(text, "-")) > maxDigits {
		return nil, errJSON
	}
	n, _ := new(big.Int).SetString(text, 10)
	return n, nil
}

func (p *parser) digits() int {
	start := p.at
	for p.at < len(p.in) && p.in[p.at] >= '0' && p.in[p.at] <= '9' {
		p.at++
	}
	return p.at - start
}

// equal is Python's == for two parsed values.
func equal(a, b any) bool {
	if x, ok := a.(float64); ok && math.IsNaN(x) {
		return false
	}
	return same(a, b)
}

// same is equal, but NaN is the same as NaN. Python treats values inside a list or an
// object that way, because its JSON reader returns one single NaN.
func same(a, b any) bool {
	switch a := a.(type) {
	case nil:
		return b == nil
	case string:
		b, ok := b.(string)
		return ok && a == b
	case []any:
		b, ok := b.([]any)
		return ok && slices.EqualFunc(a, b, same)
	case map[string]any:
		b, ok := b.(map[string]any)
		if !ok || len(a) != len(b) {
			return false
		}
		for key, x := range a {
			if y, ok := b[key]; !ok || !same(x, y) {
				return false
			}
		}
		return true
	}
	return sameNumber(a, b)
}

func sameNumber(a, b any) bool {
	x, okX := whole(a)
	y, okY := whole(b)
	if okX && okY {
		return x == y
	}
	fx, floatX := a.(float64)
	fy, floatY := b.(float64)
	if floatX && floatY {
		return fx == fy || math.IsNaN(fx) && math.IsNaN(fy)
	}
	// The remaining cases are rare: a large whole number, or a whole number and a float.
	// They are compared exactly.
	bigX, bigY := exact(a), exact(b)
	return bigX != nil && bigY != nil && bigX.Cmp(bigY) == 0
}

// whole returns bools and ordinary whole numbers.
func whole(v any) (int64, bool) {
	switch v := v.(type) {
	case bool:
		if v {
			return 1, true
		}
		return 0, true
	case int64:
		return v, true
	}
	return 0, false
}

func exact(v any) *big.Rat {
	switch v := v.(type) {
	case float64:
		return new(big.Rat).SetFloat64(v) // nil if not finite
	case *big.Int:
		return new(big.Rat).SetInt(v)
	}
	if n, ok := whole(v); ok {
		return new(big.Rat).SetInt64(n)
	}
	return nil
}

var errTooLarge = errors.New("whole number too large for a float")

// near compares numbers with a tolerance and everything else with ==.
func near(a, b any) (bool, error) {
	x, boolX := a.(bool)
	y, boolY := b.(bool)
	if boolX || boolY {
		return boolX && boolY && x == y, nil
	}
	fx, okX, errX := toFloat(a)
	fy, okY, errY := toFloat(b)
	if okX && okY {
		return isClose(fx, fy), errors.Join(errX, errY)
	}
	listA, okA := a.([]any)
	listB, okB := b.([]any)
	if okA && okB && len(listA) == len(listB) {
		for i := range listA {
			if ok, err := near(listA[i], listB[i]); !ok || err != nil {
				return false, err
			}
		}
		return true, nil
	}
	return equal(a, b), nil
}

func toFloat(v any) (f float64, isNumber bool, err error) {
	switch v := v.(type) {
	case float64:
		return v, true, nil
	case int64:
		return float64(v), true, nil
	case *big.Int:
		f, _ := new(big.Float).SetInt(v).Float64()
		if math.IsInf(f, 0) {
			return 0, true, errTooLarge
		}
		return f, true, nil
	}
	return 0, false, nil
}

// isClose is math.isclose with both tolerances set to 1e-6.
func isClose(a, b float64) bool {
	const tolerance = 1e-6
	if a == b {
		return true
	}
	if math.IsInf(a, 0) || math.IsInf(b, 0) {
		return false
	}
	diff := math.Abs(b - a)
	return diff <= math.Abs(tolerance*b) || diff <= math.Abs(tolerance*a) || diff <= tolerance
}

// parseFloat is float(text). Unlike Go it accepts digits of every script and 1_000, and
// refuses hexadecimal.
func parseFloat(text string) (float64, bool) {
	var out strings.Builder
	lastDigit, underscore := false, false
	for _, r := range text {
		if r > unicode.MaxASCII {
			if r = decimalDigit(r); r < 0 {
				return 0, false
			}
		}
		digit := r >= '0' && r <= '9'
		if underscore && !digit || r == '_' && !lastDigit {
			return 0, false
		}
		lastDigit, underscore = digit, r == '_'
		if !underscore {
			out.WriteRune(r)
		}
	}
	ascii := out.String()
	if underscore || strings.ContainsAny(ascii, "xXpP") {
		return 0, false
	}
	if strings.EqualFold(ascii, "+nan") || strings.EqualFold(ascii, "-nan") {
		return math.NaN(), true
	}
	f, err := strconv.ParseFloat(ascii, 64)
	return f, err == nil || errors.Is(err, strconv.ErrRange)
}

// decimalDigit turns a digit of another script into an ASCII digit. Unicode keeps the
// ten digits of a script next to each other, in order.
func decimalDigit(r rune) rune {
	for _, table := range unicode.Nd.R16 {
		if r >= rune(table.Lo) && r <= rune(table.Hi) {
			return '0' + (r-rune(table.Lo))%10
		}
	}
	for _, table := range unicode.Nd.R32 {
		if r >= rune(table.Lo) && r <= rune(table.Hi) {
			return '0' + (r-rune(table.Lo))%10
		}
	}
	return -1
}

// writeJSON is json.dumps(value, sort_keys=True).
func writeJSON(out *strings.Builder, value any) {
	switch v := value.(type) {
	case nil:
		out.WriteString("null")
	case bool:
		out.WriteString(strconv.FormatBool(v))
	case int64:
		out.WriteString(strconv.FormatInt(v, 10))
	case *big.Int:
		out.WriteString(v.String())
	case float64:
		out.WriteString(formatFloat(v))
	case string:
		writeText(out, v)
	case []any:
		out.WriteByte('[')
		for i, item := range v {
			if i > 0 {
				out.WriteString(", ")
			}
			writeJSON(out, item)
		}
		out.WriteByte(']')
	case map[string]any:
		keys := make([]string, 0, len(v))
		for key := range v {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		out.WriteByte('{')
		for i, key := range keys {
			if i > 0 {
				out.WriteString(", ")
			}
			writeText(out, key)
			out.WriteString(": ")
			writeJSON(out, v[key])
		}
		out.WriteByte('}')
	}
}

// writeText is quote for text that can hold half of a surrogate pair.
func writeText(out *strings.Builder, s string) {
	out.WriteByte('"')
	for i := 0; i < len(s); {
		r, size := utf8.DecodeRuneInString(s[i:])
		if r == utf8.RuneError && size == 1 && i+2 < len(s) {
			r, size = rune(s[i]&0x0f)<<12|rune(s[i+1]&0x3f)<<6|rune(s[i+2]&0x3f), 3
		}
		writeQuoted(out, r)
		i += size
	}
	out.WriteByte('"')
}

// formatFloat is repr(float), or the JSON names of the special values.
func formatFloat(f float64) string {
	switch {
	case math.IsNaN(f):
		return "NaN"
	case math.IsInf(f, 1):
		return "Infinity"
	case math.IsInf(f, -1):
		return "-Infinity"
	}
	if abs := math.Abs(f); f != 0 && (abs < 1e-4 || abs >= 1e16) {
		return strconv.FormatFloat(f, 'e', -1, 64)
	}
	text := strconv.FormatFloat(f, 'f', -1, 64)
	if !strings.Contains(text, ".") {
		text += ".0"
	}
	return text
}
