package server

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"time"
)

// Caller checks that a request comes from Cloud Tasks. Cloud Run has already checked that
// the caller may use this service. This second check, which the first executor has too,
// keeps out other accounts, and everybody if the service is ever made public by mistake.
type Caller struct {
	Audience string // the aud claim of the token
	Email    string // the service account of the queue

	keysURL string // changed by tests
	client  http.Client
	now     func() time.Time

	mu   sync.Mutex
	keys map[string]*rsa.PublicKey
	read time.Time
}

func NewCaller(audience, email string) *Caller {
	return &Caller{
		Audience: audience, Email: email,
		keysURL: "https://www.googleapis.com/oauth2/v3/certs",
		client:  http.Client{Timeout: 10 * time.Second},
		now:     time.Now,
	}
}

var errCaller = errors.New("not allowed")

const (
	clockDifference = 30 * time.Second
	keepKeys        = time.Hour
)

// Check returns errCaller, with a reason, if the token is not good, and another error if
// Google's keys cannot be read.
func (c *Caller) Check(ctx context.Context, authorization string) error {
	token, ok := strings.CutPrefix(authorization, "Bearer ")
	parts := strings.Split(token, ".")
	if !ok || len(parts) != 3 {
		return fmt.Errorf("%w: no token", errCaller)
	}
	var header struct{ Alg, Kid string }
	var claims struct {
		Iss, Aud, Email string
		Exp, Iat        int64
		Verified        bool `json:"email_verified"`
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || decodePart(parts[0], &header) != nil || decodePart(parts[1], &claims) != nil || header.Alg != "RS256" {
		return fmt.Errorf("%w: malformed token", errCaller)
	}
	key, err := c.key(ctx, header.Kid)
	if err != nil {
		return err
	}
	hash := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if key == nil || rsa.VerifyPKCS1v15(key, crypto.SHA256, hash[:], signature) != nil {
		return fmt.Errorf("%w: bad signature", errCaller)
	}
	now := c.now()
	switch {
	case claims.Iss != "https://accounts.google.com" && claims.Iss != "accounts.google.com":
		return fmt.Errorf("%w: wrong issuer", errCaller)
	case now.After(time.Unix(claims.Exp, 0).Add(clockDifference)) || now.Before(time.Unix(claims.Iat, 0).Add(-clockDifference)):
		return fmt.Errorf("%w: expired", errCaller)
	case claims.Aud != c.Audience:
		return fmt.Errorf("%w: wrong audience", errCaller)
	case claims.Email != c.Email || !claims.Verified:
		return fmt.Errorf("%w: wrong account", errCaller)
	}
	return nil
}

func decodePart(part string, into any) error {
	data, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, into)
}

// LoadKeys reads Google's keys ahead of the first request.
func (c *Caller) LoadKeys(ctx context.Context) { c.key(ctx, "") }

// key returns nil if there is no such key.
func (c *Caller) key(ctx context.Context, id string) (*rsa.PublicKey, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	age := c.now().Sub(c.read)
	if key := c.keys[id]; key != nil && age < keepKeys || age < time.Minute {
		return key, nil
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.keysURL, nil)
	if err != nil {
		return nil, err
	}
	response, err := c.client.Do(request)
	if err != nil {
		return nil, fmt.Errorf("read keys: %w", err)
	}
	defer response.Body.Close()
	var list struct {
		Keys []struct{ Kid, Kty, N, E string }
	}
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("read keys: status %d", response.StatusCode)
	}
	if err := json.NewDecoder(http.MaxBytesReader(nil, response.Body, 1<<20)).Decode(&list); err != nil {
		return nil, fmt.Errorf("read keys: %w", err)
	}
	keys := map[string]*rsa.PublicKey{}
	for _, k := range list.Keys {
		n, err1 := base64.RawURLEncoding.DecodeString(k.N)
		e, err2 := base64.RawURLEncoding.DecodeString(k.E)
		if k.Kty == "RSA" && err1 == nil && err2 == nil && len(e) <= 4 {
			keys[k.Kid] = &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(new(big.Int).SetBytes(e).Int64())}
		}
	}
	c.keys, c.read = keys, c.now()
	return keys[id], nil
}
