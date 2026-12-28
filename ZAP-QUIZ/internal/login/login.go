// Package login finds out who sent a request. Sessions and users belong to the API (ZAP-BE,
// app/auth); this package only reads them.
package login

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

var (
	ErrSignIn      = errors.New("not signed in")
	ErrUnavailable = errors.New("the login cannot be checked")
)

type User struct {
	ID        string `bson:"id"`
	Name      string `bson:"name"`
	Email     string `bson:"email"`
	StudentID string `bson:"studentId"`
	College   string `bson:"collegeName"`
}

const (
	keep    = time.Minute
	keepMax = 5000
)

type entry struct {
	until time.Time
	user  *User
}

type Checker struct {
	database *mongo.Database
	api      string // address of the API
	client   http.Client
	now      func() time.Time

	mu    sync.Mutex
	users map[string]entry // by the hash of the token
	hosts map[string]entry
}

func New(database *mongo.Database, api string) *Checker {
	return &Checker{
		database: database, api: strings.TrimRight(api, "/"),
		client: http.Client{Timeout: 10 * time.Second}, now: time.Now,
		users: map[string]entry{}, hosts: map[string]entry{},
	}
}

func hash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func (c *Checker) cached(from map[string]entry, key string) (*User, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := from[key]
	return e.user, ok && c.now().Before(e.until)
}

func (c *Checker) remember(in map[string]entry, key string, e entry) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(in) >= keepMax {
		now := c.now()
		for k, old := range in {
			if !now.Before(old.until) {
				delete(in, k)
			}
		}
		for k := range in { // still full: any others go
			if len(in) < keepMax*9/10 {
				break
			}
			delete(in, k)
		}
	}
	in[key] = e
}

// User returns ErrSignIn if the token is not good, and another error if the database does not
// answer.
func (c *Checker) User(ctx context.Context, token string) (*User, error) {
	if token == "" || len(token) > 1000 {
		return nil, ErrSignIn
	}
	key := hash(token)
	if user, ok := c.cached(c.users, key); ok {
		return user, nil
	}
	var session struct {
		UserID    string    `bson:"userId"`
		ExpiresAt time.Time `bson:"expiresAt"`
	}
	err := c.database.Collection("sessions").FindOne(ctx, bson.M{"_id": key},
		options.FindOne().SetProjection(bson.M{"_id": 0, "userId": 1, "expiresAt": 1})).Decode(&session)
	if err != nil {
		return nil, missing(err)
	}
	if session.UserID == "" || !c.now().Before(session.ExpiresAt) {
		return nil, ErrSignIn
	}
	user := &User{}
	err = c.database.Collection("users").FindOne(ctx,
		bson.M{"$or": bson.A{bson.M{"id": session.UserID}, bson.M{"_id": session.UserID}}},
		options.FindOne().SetProjection(bson.M{"_id": 0, "id": 1, "name": 1, "email": 1, "studentId": 1, "collegeName": 1})).Decode(user)
	if err != nil {
		return nil, missing(err)
	}
	if user.ID == "" || user.Email == "" {
		return nil, ErrSignIn
	}
	until := c.now().Add(keep)
	if session.ExpiresAt.Before(until) {
		until = session.ExpiresAt
	}
	c.remember(c.users, key, entry{until, user})
	return user, nil
}

func missing(err error) error {
	if errors.Is(err, mongo.ErrNoDocuments) {
		return ErrSignIn
	}
	return fmt.Errorf("%w: %w", ErrUnavailable, err)
}

// IsHost asks the API, which alone knows the rule for admins. Only a yes is kept.
func (c *Checker) IsHost(ctx context.Context, token string) (bool, error) {
	key := hash(token)
	if _, ok := c.cached(c.hosts, key); ok {
		return true, nil
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.api+"/api/v1/auth/me", nil)
	if err != nil {
		return false, err
	}
	request.Header.Set("Authorization", "Bearer "+token)
	response, err := c.client.Do(request)
	if err != nil {
		return false, fmt.Errorf("%w: the API does not answer", ErrUnavailable)
	}
	defer response.Body.Close()
	switch {
	case response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden:
		return false, nil
	case response.StatusCode != http.StatusOK:
		return false, fmt.Errorf("%w: the API answers %d", ErrUnavailable, response.StatusCode)
	}
	var me struct {
		IsAdmin bool `json:"isAdmin"`
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&me); err != nil {
		return false, fmt.Errorf("%w: the API answers no JSON", ErrUnavailable)
	}
	if me.IsAdmin {
		c.remember(c.hosts, key, entry{until: c.now().Add(keep)})
	}
	return me.IsAdmin, nil
}
