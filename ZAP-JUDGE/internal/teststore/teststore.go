// Package teststore reads the big tests, which are in file storage and not in the
// question. ZAP-BE writes them.
//
// A test whose texts are stored has this in the question, with input and expectedOutput
// left empty:
//
//	stored: {object: "<sha256>.json", inputChars: 1200000, expectedOutputChars: 7}
//
// The object is the JSON document {"input": "...", "expectedOutput": "..."} in UTF-8. Its
// name is the SHA-256 of its bytes in lower case hexadecimal, so a file never changes
// after it was written, and a wrong or damaged one is noticed.
package teststore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"

	"golang.org/x/sync/semaphore"
)

type Ref struct {
	Object              string `bson:"object"`
	InputChars          int64  `bson:"inputChars"`
	ExpectedOutputChars int64  `bson:"expectedOutputChars"`
}

type Texts struct{ Input, ExpectedOutput string }

// Reader returns the bytes of an object. It fails if there are more than limit.
type Reader interface {
	Read(ctx context.Context, object string, limit int64) ([]byte, error)
}

// ErrUnavailable means that storage did not really answer, so that the same object may be
// readable later. A missing or damaged object is another error.
var ErrUnavailable = errors.New("file storage is not available")

const (
	maxObject = 32 << 20
	parallel  = 4        // downloads at the same time
	budget    = 48 << 20 // bytes of texts held in memory, about
)

var objectName = regexp.MustCompile(`^[0-9a-f]{64}\.json$`)

func load(ctx context.Context, from Reader, ref Ref) (Texts, error) {
	if !objectName.MatchString(ref.Object) {
		return Texts{}, fmt.Errorf("stored test: %q is not an object name", ref.Object)
	}
	// In JSON one character takes at most 12 bytes.
	limit := min(maxObject, 12*(max(0, ref.InputChars)+max(0, ref.ExpectedOutputChars))+100)
	data, err := from.Read(ctx, ref.Object, limit)
	if err != nil {
		return Texts{}, fmt.Errorf("stored test %s: %w", ref.Object, err)
	}
	if hash := sha256.Sum256(data); hex.EncodeToString(hash[:])+".json" != ref.Object {
		return Texts{}, fmt.Errorf("stored test %s: the content does not match the name", ref.Object)
	}
	var file struct {
		Input          *string `json:"input"`
		ExpectedOutput *string `json:"expectedOutput"`
	}
	// An error of the JSON package can quote the test, so it is not passed on.
	if json.Unmarshal(data, &file) != nil || file.Input == nil || file.ExpectedOutput == nil {
		return Texts{}, fmt.Errorf("stored test %s: not a document with input and expectedOutput", ref.Object)
	}
	return Texts{*file.Input, *file.ExpectedOutput}, nil
}

// Loader downloads tests in the background, a few at a time and in order. It waits when
// too much is in memory, until Done frees some.
type Loader struct {
	cancel context.CancelFunc
	items  []item
	memory *semaphore.Weighted
}

type item struct {
	ready chan struct{}
	size  int64
	texts Texts
	err   error
}

var errNoStorage = errors.New("stored test: no storage is configured")

// Start begins to download. refs has one entry for each test, nil for one that is not
// stored. from may be nil if no test is.
func Start(ctx context.Context, from Reader, refs []*Ref) *Loader {
	ctx, cancel := context.WithCancel(ctx)
	l := &Loader{cancel: cancel, items: make([]item, len(refs)), memory: semaphore.NewWeighted(budget)}
	for i, ref := range refs {
		l.items[i].ready = make(chan struct{})
		if ref != nil {
			// Twice, because the file and its texts are in memory together for a moment.
			l.items[i].size = min(budget, 2*(max(0, ref.InputChars)+max(0, ref.ExpectedOutputChars)))
		}
	}
	go func() {
		slots := semaphore.NewWeighted(parallel)
		for i, ref := range refs {
			it := &l.items[i]
			if ref == nil {
				close(it.ready)
				continue
			}
			if from == nil {
				it.err = errNoStorage
			} else if it.err = l.memory.Acquire(ctx, it.size); it.err == nil {
				it.err = slots.Acquire(ctx, 1)
			}
			if it.err != nil {
				close(it.ready)
				continue
			}
			go func() {
				defer slots.Release(1)
				it.texts, it.err = load(ctx, from, *ref)
				close(it.ready)
			}()
		}
	}()
	return l
}

// Get waits for one test. Call it in the order of the tests, and Done after each.
func (l *Loader) Get(ctx context.Context, i int) (Texts, error) {
	select {
	case <-l.items[i].ready:
		return l.items[i].texts, l.items[i].err
	case <-ctx.Done():
		return Texts{}, ctx.Err()
	}
}

// Done frees the memory of a test that Get returned without an error.
func (l *Loader) Done(i int) {
	it := &l.items[i]
	it.texts = Texts{}
	l.memory.Release(it.size)
}

// Close stops all downloads.
func (l *Loader) Close() { l.cancel() }
