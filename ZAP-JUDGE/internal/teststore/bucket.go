package teststore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sync"
	"time"
)

// Bucket reads from Google Cloud Storage over plain HTTPS, with the token that every
// Google Cloud machine gets for its service account. It needs only this one request, and
// the official client would bring in about 60 more packages.
type Bucket struct {
	name     string
	storage  string // addresses, changed by tests
	metadata string
	client   *http.Client
	pause    time.Duration // before the second try; doubled for the third

	mu      sync.Mutex
	token   string
	expires time.Time
}

func NewBucket(name string) *Bucket {
	return &Bucket{
		name:     name,
		storage:  "https://storage.googleapis.com",
		metadata: "http://metadata.google.internal",
		client:   &http.Client{Timeout: 30 * time.Second},
		pause:    200 * time.Millisecond,
	}
}

const tries = 3

// errFinal marks an error that another try cannot cure.
var errFinal = errors.New("storage")

func (b *Bucket) Read(ctx context.Context, object string, limit int64) ([]byte, error) {
	pause := b.pause
	for try := 1; ; try++ {
		data, err := b.read(ctx, object, limit)
		if err == nil || errors.Is(err, errFinal) || ctx.Err() != nil {
			return data, err
		}
		if try == tries {
			return nil, fmt.Errorf("%w: %w", ErrUnavailable, err)
		}
		select {
		case <-time.After(pause):
			pause *= 2
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (b *Bucket) read(ctx context.Context, object string, limit int64) ([]byte, error) {
	token, err := b.accessToken(ctx)
	if err != nil {
		return nil, err
	}
	address := b.storage + "/storage/v1/b/" + url.PathEscape(b.name) + "/o/" + url.PathEscape(object) + "?alt=media"
	return b.get(ctx, address, "Authorization", "Bearer "+token, limit)
}

func (b *Bucket) accessToken(ctx context.Context) (string, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if time.Now().Before(b.expires) {
		return b.token, nil
	}
	data, err := b.get(ctx, b.metadata+"/computeMetadata/v1/instance/service-accounts/default/token", "Metadata-Flavor", "Google", 16<<10)
	if err != nil {
		return "", fmt.Errorf("access token: %w", err)
	}
	var answer struct {
		Token   string `json:"access_token"`
		Seconds int    `json:"expires_in"`
	}
	if json.Unmarshal(data, &answer) != nil || answer.Token == "" {
		return "", errors.New("access token: unexpected answer")
	}
	b.token, b.expires = answer.Token, time.Now().Add(time.Duration(answer.Seconds)*time.Second-time.Minute)
	return b.token, nil
}

func (b *Bucket) get(ctx context.Context, address, header, value string, limit int64) ([]byte, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set(header, value)
	response, err := b.client.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if code := response.StatusCode; code != http.StatusOK {
		if code >= 500 || code == http.StatusTooManyRequests || code == http.StatusRequestTimeout {
			return nil, fmt.Errorf("storage answered %d", code)
		}
		return nil, fmt.Errorf("%w answered %d", errFinal, code)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("%w: the object is larger than the question says", errFinal)
	}
	return data, nil
}
