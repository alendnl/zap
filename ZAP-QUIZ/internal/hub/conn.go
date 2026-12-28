package hub

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/coder/websocket"

	"zap-quiz/internal/live"
)

// What a connection still has to be told. Messages are made in the moment of sending, from
// the newest state, so a slow phone gets fewer messages and never old ones.
type wants uint8

const (
	wantState wants = 1 << iota
	wantCounts
	wantPing
)

type conn struct {
	socket *websocket.Conn
	user   string
	host   bool
	wake   chan struct{}

	mu     sync.Mutex
	wants  wants
	code   websocket.StatusCode // set: the connection has to end
	reason string
}

func (c *conn) signal() {
	select {
	case c.wake <- struct{}{}:
	default:
	}
}

func (c *conn) want(w wants) {
	c.mu.Lock()
	c.wants |= w
	c.mu.Unlock()
	c.signal()
}

func (c *conn) end(code websocket.StatusCode, reason string) {
	c.mu.Lock()
	if c.code == 0 {
		c.code, c.reason = code, reason
	}
	c.mu.Unlock()
	c.signal()
}

// Reserve takes a place for a connection before it is opened. The caller must call free.
func (h *Hub) Reserve() (free func(), err error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.stopping || h.connections >= maxConnections {
		return nil, ErrFull
	}
	h.connections++
	h.open.Add(1)
	return func() {
		h.mu.Lock()
		h.connections--
		h.mu.Unlock()
		h.open.Done()
	}, nil
}

// Serve sends everything of a quiz to one connection until it ends. The caller has checked
// who it is.
func (h *Hub) Serve(ctx context.Context, socket *websocket.Conn, id, user string, host bool) {
	r, err := h.enter(ctx, id)
	if err == nil && !host {
		if err = r.mustHaveJoined(ctx, user); err == nil {
			err = r.findAnswer(ctx, user)
		}
	}
	switch {
	case errors.Is(err, live.ErrGone):
		reason := NotRunning
		if quiz, err := h.game.Library.Outline(ctx, id); err == nil && quiz.Status == "LIVE" {
			reason = Interrupted
		}
		socket.Close(CodeNoQuiz, reason)
		return
	case errors.Is(err, ErrNotJoined):
		socket.Close(CodeNotJoined, "not joined")
		return
	case err != nil:
		socket.Close(websocket.StatusTryAgainLater, "try again")
		return
	}

	key := user
	if host {
		key = "host:" + user
	}
	c := &conn{socket: socket, user: user, host: host, wake: make(chan struct{}, 1)}
	c.want(wantState)
	r.add(key, c)
	defer r.remove(key, c)
	h.mu.Lock()
	if h.stopping {
		c.end(websocket.StatusServiceRestart, "restart")
	}
	h.mu.Unlock()

	// The page sends nothing any more. Reading goes on to notice when it is gone.
	ctx = socket.CloseRead(ctx)
	life := time.NewTimer(h.life())
	defer life.Stop()
	for {
		select {
		case <-ctx.Done():
			socket.CloseNow()
			return
		case <-life.C:
			c.end(websocket.StatusServiceRestart, "reconnect")
		case <-c.wake:
		}
		c.mu.Lock()
		wants, code, reason := c.wants, c.code, c.reason
		c.wants = 0
		c.mu.Unlock()
		if code != 0 {
			socket.Close(code, reason)
			return
		}
		if wants == 0 {
			continue
		}
		write, cancel := context.WithTimeout(ctx, writeTime)
		err := socket.Write(write, websocket.MessageText, r.next(c, wants))
		cancel()
		if err != nil {
			socket.CloseNow()
			return
		}
	}
}

func (r *room) next(c *conn, wants wants) []byte {
	switch {
	case wants&wantState != 0 && c.host:
		return r.hostMessage()
	case wants&wantState != 0:
		return r.message(c.user)
	}
	message := struct {
		Type string `json:"type"`
		*live.Counts
		Connected *int  `json:"connected,omitempty"`
		Now       int64 `json:"now"`
	}{Type: "ping", Now: r.hub.game.Now().UnixMilli()}
	if wants&wantCounts != 0 {
		r.mu.Lock()
		counts := r.counts
		r.mu.Unlock()
		message.Type, message.Counts = "counts", &counts
		if c.host {
			message.Connected = &counts.Connected
		}
	}
	data, _ := json.Marshal(message) // cannot fail
	return data
}

func (r *room) add(key string, c *conn) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.endCode != 0 {
		c.end(r.endCode, r.endReason)
	}
	list := append(r.users[key], c)
	if len(list) > maxForUser {
		list[0].end(CodeTooMany, "open in too many places")
		list = append([]*conn(nil), list[1:]...)
	}
	r.users[key] = list
}

func (r *room) remove(key string, c *conn) {
	r.mu.Lock()
	defer r.mu.Unlock()
	var rest []*conn
	for _, other := range r.users[key] {
		if other != c {
			rest = append(rest, other)
		}
	}
	if len(rest) == 0 {
		delete(r.users, key)
	} else {
		r.users[key] = rest
	}
}

// Stop asks every page to connect again, to another copy, and waits until they are gone.
func (h *Hub) Stop(ctx context.Context) {
	h.mu.Lock()
	h.stopping = true
	rooms := make([]*room, 0, len(h.rooms))
	for _, r := range h.rooms {
		rooms = append(rooms, r)
	}
	h.mu.Unlock()
	for _, r := range rooms {
		r.each(func(c *conn) { c.end(websocket.StatusServiceRestart, "restart") })
	}
	done := make(chan struct{})
	go func() { h.open.Wait(); close(done) }()
	select {
	case <-done:
	case <-ctx.Done():
	}
	for _, r := range rooms {
		r.stop()
	}
}
