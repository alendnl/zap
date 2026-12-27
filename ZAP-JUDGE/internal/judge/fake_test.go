package judge

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"zap-judge/internal/store"
	"zap-judge/internal/teststore"
)

// fakeDatabase holds one submission and one question in memory.
type fakeDatabase struct {
	mu         sync.Mutex
	state      store.State // Ours: free to claim, and then ours until it is changed
	sub        store.Submission
	question   *store.Question
	result     *store.Result
	released   string
	activities int
	renewals   int
	uncounted  bool // the last Release took the try back
	saves      int
	asked      string // language and publicOnly of the last question read

	claimError, questionError, saveError, renewError, activityError error
	questionBack, saveBack                                          time.Time // the errors end then, if set
	onRenew                                                         func()
	onSave                                                          func()
}

func (f *fakeDatabase) Claim(context.Context, string, string) (*store.Submission, store.State, error) {
	sub := f.sub
	if f.claimError != nil || f.state != store.Ours {
		return &sub, f.state, f.claimError
	}
	sub.Judge.Tries++
	return &sub, store.Ours, nil
}

func (f *fakeDatabase) Renew(context.Context, *store.Submission) (store.State, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.renewals++
	if f.onRenew != nil {
		f.onRenew()
	}
	return f.state, f.renewError
}

func (f *fakeDatabase) Question(_ context.Context, _, _, language string, publicOnly bool) (*store.Question, error) {
	f.asked = language
	if isPast(f.questionBack) {
		f.questionError = nil
	}
	if f.question == nil || f.questionError != nil {
		return nil, f.questionError
	}
	q := *f.question
	q.Tests = nil
	for _, test := range f.question.Tests {
		if !publicOnly || test.Visibility != store.Hidden {
			q.Tests = append(q.Tests, test)
		}
	}
	return &q, nil
}

func (f *fakeDatabase) Save(ctx context.Context, _ *store.Submission, result *store.Result) (store.State, error) {
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	f.saves++
	if f.onSave != nil {
		f.onSave()
	}
	if isPast(f.saveBack) {
		f.saveError = nil
	}
	if f.saveError != nil || f.state != store.Ours {
		return f.state, f.saveError
	}
	f.result, f.state = result, store.Finished
	return store.Ours, nil
}

func (f *fakeDatabase) Release(ctx context.Context, _ *store.Submission, uncount bool, message string) (store.State, error) {
	if ctx.Err() == nil {
		f.released, f.uncounted = message, uncount
	}
	return store.Ours, ctx.Err()
}

func (f *fakeDatabase) RecordActivity(context.Context, *store.Submission, *store.Result) error {
	f.activities++
	return f.activityError
}

func isPast(t time.Time) bool { return !t.IsZero() && time.Now().After(t) }

type fakeStorage map[string][]byte

type storageDown struct{}

func (storageDown) Read(context.Context, string, int64) ([]byte, error) {
	return nil, fmt.Errorf("%w: storage answered 503", teststore.ErrUnavailable)
}

func (f fakeStorage) Read(_ context.Context, object string, _ int64) ([]byte, error) {
	if data, ok := f[object]; ok {
		return data, nil
	}
	return nil, errors.New("not there")
}

func (f fakeStorage) put(input, expected string) *teststore.Ref {
	data, _ := json.Marshal(map[string]string{"input": input, "expectedOutput": expected})
	hash := sha256.Sum256(data)
	name := hex.EncodeToString(hash[:]) + ".json"
	f[name] = data
	return &teststore.Ref{Object: name, InputChars: int64(len(input)), ExpectedOutputChars: int64(len(expected))}
}
