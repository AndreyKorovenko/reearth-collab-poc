package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type Client struct {
	ID        string
	RoomID    string
	Conn      *websocket.Conn
	writeMu   sync.Mutex
	closeOnce sync.Once
	chatMu    sync.Mutex
	lastChat  time.Time
}

func (c *Client) Close() {
	c.closeOnce.Do(func() {
		_ = c.Conn.Close()
	})
}

func (c *Client) Send(messageType int, payload []byte) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return c.Conn.WriteMessage(messageType, payload)
}

func (c *Client) AllowChat(now time.Time) bool {
	c.chatMu.Lock()
	defer c.chatMu.Unlock()

	if !c.lastChat.IsZero() && now.Sub(c.lastChat) < chatRateLimit {
		return false
	}

	c.lastChat = now
	return true
}

type Room struct {
	clients map[*Client]struct{}
	actions map[string]*actionHistory
}

type remotePresence struct {
	users     map[string]struct{}
	updatedAt time.Time
}

const maxChatHistory = 20

const maxUndoHistory = 10

const lockTimeout = 10 * time.Second

const chatRateLimit = 5 * time.Second

const maxMessageSize = 1024

type actionHistory struct {
	past       []point
	future     []point
	current    point
	hasCurrent bool
}

type point struct {
	X int `json:"x"`
	Y int `json:"y"`
}

type moveMessage struct {
	Type string `json:"type"`
	X    int    `json:"x"`
	Y    int    `json:"y"`
}

type ChatMessage struct {
	Type   string    `json:"type"`
	Author string    `json:"author"`
	Text   string    `json:"text"`
	Time   time.Time `json:"time"`
}

type historyMessage struct {
	Type     string        `json:"type"`
	Messages []ChatMessage `json:"messages"`
}

type identityMessage struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

type lockMessage struct {
	Type  string `json:"type"`
	Owner string `json:"owner,omitempty"`
}

type errorMessage struct {
	Type  string `json:"type"`
	Error string `json:"error"`
}

func sendErrorMessage(client *Client, text string) {
	payload, err := json.Marshal(errorMessage{Type: "error", Error: text})
	if err != nil {
		log.Printf("error message marshal error: %v", err)
		return
	}

	if err := client.Send(websocket.TextMessage, payload); err != nil {
		log.Printf("error send to client %s failed: %v", client.ID, err)
	}
}

type Hub struct {
	mu       sync.RWMutex
	rooms    map[string]*Room
	locks    map[string]string
	lockSeen map[string]time.Time
	presence map[string]map[string]remotePresence
}

func NewHub() *Hub {
	return &Hub{
		rooms:    make(map[string]*Room),
		locks:    make(map[string]string),
		lockSeen: make(map[string]time.Time),
		presence: make(map[string]map[string]remotePresence),
	}
}

func (h *Hub) Join(client *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()

	room, ok := h.rooms[client.RoomID]
	if !ok {
		room = &Room{
			clients: make(map[*Client]struct{}),
			actions: make(map[string]*actionHistory),
		}
		h.rooms[client.RoomID] = room
	}
	room.clients[client] = struct{}{}
	log.Printf("client %s joined room %s", client.ID, client.RoomID)
}

func (h *Hub) Leave(client *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()

	room, ok := h.rooms[client.RoomID]
	if !ok {
		return
	}
	if _, exists := room.clients[client]; !exists {
		return
	}

	delete(room.clients, client)
	log.Printf("client %s left room %s", client.ID, client.RoomID)

	if len(room.clients) == 0 {
		delete(h.rooms, client.RoomID)
	}
}

func (h *Hub) Lock(roomID, clientID string) string {
	h.mu.Lock()
	defer h.mu.Unlock()

	if owner, ok := h.locks[roomID]; ok && owner != clientID {
		return owner
	}

	h.locks[roomID] = clientID
	h.lockSeen[roomID] = time.Now()
	return clientID
}

func (h *Hub) Unlock(roomID, clientID string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	owner, ok := h.locks[roomID]
	if !ok || owner != clientID {
		return false
	}

	delete(h.locks, roomID)
	delete(h.lockSeen, roomID)
	return true
}

func (h *Hub) ApplyRemoteLock(roomID, owner string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	if h.locks[roomID] == owner {
		h.lockSeen[roomID] = time.Now()
		return false
	}

	h.locks[roomID] = owner
	h.lockSeen[roomID] = time.Now()
	return true
}

func (h *Hub) ApplyRemoteUnlock(roomID, owner string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()

	current, ok := h.locks[roomID]
	if !ok || (owner != "" && current != owner) {
		return false
	}

	delete(h.locks, roomID)
	delete(h.lockSeen, roomID)
	return true
}

func (h *Hub) TouchCurrentLock(roomID string) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if _, ok := h.locks[roomID]; ok {
		h.lockSeen[roomID] = time.Now()
	}
}

func (h *Hub) IsOwner(roomID, clientID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()

	return h.locks[roomID] == clientID
}

func (h *Hub) Owner(roomID string) (string, bool) {
	h.mu.RLock()
	defer h.mu.RUnlock()

	owner, ok := h.locks[roomID]
	return owner, ok
}

func (h *Hub) TouchLock(roomID, clientID string) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if h.locks[roomID] == clientID {
		h.lockSeen[roomID] = time.Now()
	}
}

func (h *Hub) ReleaseExpiredLocks(now time.Time) {
	type expiredLock struct {
		roomID string
		owner  string
	}

	h.mu.Lock()
	expired := make([]expiredLock, 0)
	for roomID, owner := range h.locks {
		last, ok := h.lockSeen[roomID]
		if !ok || now.Sub(last) > lockTimeout {
			delete(h.locks, roomID)
			delete(h.lockSeen, roomID)
			expired = append(expired, expiredLock{roomID: roomID, owner: owner})
			log.Printf("lock in room %s expired (owner=%s)", roomID, owner)
		}
	}
	h.mu.Unlock()

	for _, item := range expired {
		h.BroadcastUnlocked(item.roomID)
		publishLockEvent(item.roomID, "unlock", item.owner)
	}
}

func (h *Hub) SetRemotePresence(roomID, origin string, users []string) {
	h.mu.Lock()
	defer h.mu.Unlock()

	perServer := h.presence[roomID]
	if perServer == nil {
		perServer = make(map[string]remotePresence)
		h.presence[roomID] = perServer
	}

	set := make(map[string]struct{}, len(users))
	for _, id := range users {
		if id == "" {
			continue
		}
		set[id] = struct{}{}
	}

	perServer[origin] = remotePresence{users: set, updatedAt: time.Now()}
}

func (h *Hub) StartLockReaper(interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for now := range ticker.C {
		h.ReleaseExpiredLocks(now)
	}
}

func (h *Hub) ensureHistory(room *Room, clientID string) *actionHistory {
	history := room.actions[clientID]
	if history == nil {
		// Seed with the frontend default position so the first move_end
		// creates an undo step back to the initial state.
		history = &actionHistory{
			current:    point{X: 40, Y: 40},
			hasCurrent: true,
		}
		room.actions[clientID] = history
	}
	return history
}

func (h *Hub) RecordMove(roomID, clientID string, p point) {
	h.mu.Lock()
	defer h.mu.Unlock()

	room, ok := h.rooms[roomID]
	if !ok {
		return
	}

	history := h.ensureHistory(room, clientID)

	// Ignore no-op moves: not a new action, so keep redo stack intact.
	if history.hasCurrent && history.current == p {
		return
	}

	if history.hasCurrent {
		history.past = append(history.past, history.current)
		if len(history.past) > maxUndoHistory {
			history.past = history.past[len(history.past)-maxUndoHistory:]
		}
	}

	history.current = p
	history.hasCurrent = true
	// New action starts a new branch: redo stack must be fully cleared.
	history.future = nil
}

func (h *Hub) Undo(roomID, clientID string) (point, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	room, ok := h.rooms[roomID]
	if !ok {
		return point{}, false
	}

	history := room.actions[clientID]
	if history == nil || len(history.past) == 0 || !history.hasCurrent {
		return point{}, false
	}

	// Move pointer only: undo/redo are not recorded as new actions.
	history.future = append(history.future, history.current)

	p := history.past[len(history.past)-1]
	history.past = history.past[:len(history.past)-1]
	history.current = p

	return p, true
}

func (h *Hub) Redo(roomID, clientID string) (point, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()

	room, ok := h.rooms[roomID]
	if !ok {
		return point{}, false
	}

	history := room.actions[clientID]
	if history == nil || len(history.future) == 0 || !history.hasCurrent {
		return point{}, false
	}

	// Move pointer only: undo/redo are not recorded as new actions.
	history.past = append(history.past, history.current)

	p := history.future[len(history.future)-1]
	history.future = history.future[:len(history.future)-1]
	history.current = p

	return p, true
}

func (h *Hub) BroadcastPositionAll(roomID string, p point) {
	payload, err := json.Marshal(moveMessage{
		Type: "move",
		X:    p.X,
		Y:    p.Y,
	})
	if err != nil {
		log.Printf("position marshal error: %v", err)
		return
	}

	h.BroadcastAll(roomID, websocket.TextMessage, payload)
	publishRoomEvent(roomID, payload)
}

func (h *Hub) Broadcast(roomID string, sender *Client, messageType int, payload []byte) {
	h.mu.RLock()
	room, ok := h.rooms[roomID]
	if !ok {
		h.mu.RUnlock()
		return
	}

	recipients := make([]*Client, 0, len(room.clients))
	for client := range room.clients {
		if client != sender {
			recipients = append(recipients, client)
		}
	}
	h.mu.RUnlock()

	for _, client := range recipients {
		if err := client.Send(messageType, payload); err != nil {
			log.Printf("write error for client %s: %v", client.ID, err)
			h.Leave(client)
			client.Close()
		}
	}
}

type presenceMessage struct {
	Type  string   `json:"type"`
	Users []string `json:"users"`
}

func (h *Hub) Users(roomID string) []string {
	h.mu.RLock()
	defer h.mu.RUnlock()

	seen := make(map[string]struct{})

	if room, ok := h.rooms[roomID]; ok {
		for client := range room.clients {
			seen[client.ID] = struct{}{}
		}
	}

	if perServer, ok := h.presence[roomID]; ok {
		for _, rp := range perServer {
			for id := range rp.users {
				seen[id] = struct{}{}
			}
		}
	}

	users := make([]string, 0, len(seen))
	for id := range seen {
		users = append(users, id)
	}
	sort.Strings(users)

	return users
}

func (h *Hub) LocalUsers(roomID string) []string {
	h.mu.RLock()
	defer h.mu.RUnlock()

	room, ok := h.rooms[roomID]
	if !ok {
		return []string{}
	}

	users := make([]string, 0, len(room.clients))
	for client := range room.clients {
		users = append(users, client.ID)
	}
	sort.Strings(users)
	return users
}

func (h *Hub) broadcastPresencePayload(roomID string) {
	payload, err := json.Marshal(presenceMessage{
		Type:  "presence",
		Users: h.Users(roomID),
	})
	if err != nil {
		log.Printf("presence marshal error: %v", err)
		return
	}

	h.BroadcastAll(roomID, websocket.TextMessage, payload)
}

func (h *Hub) BroadcastPresence(roomID string) {
	h.broadcastPresencePayload(roomID)
	publishPresenceEvent(roomID, h.LocalUsers(roomID))
}

func (h *Hub) BroadcastPresenceFromRemote(roomID string) {
	h.broadcastPresencePayload(roomID)
}

func (h *Hub) BroadcastAll(roomID string, messageType int, payload []byte) {
	h.mu.RLock()
	room, ok := h.rooms[roomID]
	if !ok {
		h.mu.RUnlock()
		return
	}

	recipients := make([]*Client, 0, len(room.clients))
	for client := range room.clients {
		recipients = append(recipients, client)
	}
	h.mu.RUnlock()

	for _, client := range recipients {
		if err := client.Send(messageType, payload); err != nil {
			log.Printf("write error for client %s: %v", client.ID, err)
			h.Leave(client)
			client.Close()
		}
	}
}

func (h *Hub) SendHistory(client *Client) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	messages, err := LoadChatHistory(ctx, client.RoomID)
	if err != nil {
		log.Printf("history load error for client %s: %v", client.ID, err)
		messages = []ChatMessage{}
	}

	payload, err := json.Marshal(historyMessage{
		Type:     "history",
		Messages: messages,
	})
	if err != nil {
		log.Printf("history marshal error: %v", err)
		return
	}

	if err := client.Send(websocket.TextMessage, payload); err != nil {
		log.Printf("history send error for client %s: %v", client.ID, err)
		client.Close()
	}
}

func (h *Hub) SendIdentity(client *Client) {
	payload, err := json.Marshal(identityMessage{
		Type: "identity",
		ID:   client.ID,
	})
	if err != nil {
		log.Printf("identity marshal error: %v", err)
		return
	}

	if err := client.Send(websocket.TextMessage, payload); err != nil {
		log.Printf("identity send error for client %s: %v", client.ID, err)
		client.Close()
	}
}

func (h *Hub) SendLockState(client *Client) {
	owner, ok := h.Owner(client.RoomID)

	message := lockMessage{Type: "unlocked"}
	if ok {
		message = lockMessage{Type: "locked", Owner: owner}
	}

	payload, err := json.Marshal(message)
	if err != nil {
		log.Printf("lock state marshal error: %v", err)
		return
	}

	if err := client.Send(websocket.TextMessage, payload); err != nil {
		log.Printf("lock state send error for client %s: %v", client.ID, err)
		client.Close()
	}
}

func (h *Hub) BroadcastLocked(roomID, owner string) {
	payload, err := json.Marshal(lockMessage{Type: "locked", Owner: owner})
	if err != nil {
		log.Printf("locked marshal error: %v", err)
		return
	}

	h.BroadcastAll(roomID, websocket.TextMessage, payload)
}

func (h *Hub) BroadcastUnlocked(roomID string) {
	payload, err := json.Marshal(lockMessage{Type: "unlocked"})
	if err != nil {
		log.Printf("unlocked marshal error: %v", err)
		return
	}

	h.BroadcastAll(roomID, websocket.TextMessage, payload)
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  1024,
	WriteBufferSize: 1024,
	CheckOrigin: func(r *http.Request) bool {
		return true
	},
}

var (
	idMu   sync.Mutex
	nextID = 1
)

func newClientID() string {
	idMu.Lock()
	defer idMu.Unlock()
	id := nextID
	nextID++
	return fmt.Sprintf("%s-client-%d", serverID, id)
}

func serveWS(hub *Hub, w http.ResponseWriter, r *http.Request) {
	if err := authenticateRequest(r); err != nil {
		log.Printf("unauthorized websocket attempt from %s: %v", r.RemoteAddr, err)
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("upgrade error: %v", err)
		return
	}

	roomID := r.URL.Query().Get("room")
	if roomID == "" {
		roomID = "default"
	}

	client := &Client{
		ID:     newClientID(),
		RoomID: roomID,
		Conn:   conn,
	}

	hub.Join(client)
	hub.SendIdentity(client)
	hub.SendHistory(client)
	hub.SendLockState(client)
	hub.BroadcastPresence(client.RoomID)

	defer func() {
		hub.Leave(client)
		if hub.Unlock(client.RoomID, client.ID) {
			hub.BroadcastUnlocked(client.RoomID)
			publishLockEvent(client.RoomID, "unlock", client.ID)
		}
		hub.BroadcastPresence(client.RoomID)
		client.Close()
	}()

	for {
		messageType, payload, err := conn.ReadMessage()
		if err != nil {
			if !websocket.IsCloseError(err, websocket.CloseNormalClosure, websocket.CloseGoingAway) {
				log.Printf("read error for client %s: %v", client.ID, err)
			}
			return
		}

		if len(payload) > maxMessageSize {
			sendErrorMessage(client, "message too large")
			continue
		}

		if !json.Valid(payload) {
			sendErrorMessage(client, "invalid JSON")
			continue
		}

		var incoming struct {
			Type string  `json:"type"`
			Text string  `json:"text"`
			X    float64 `json:"x"`
			Y    float64 `json:"y"`
		}
		if err := json.Unmarshal(payload, &incoming); err != nil {
			sendErrorMessage(client, "invalid message")
			continue
		}

		switch incoming.Type {
		case "chat":
			text := strings.TrimSpace(incoming.Text)
			if text == "" {
				continue
			}
			if !client.AllowChat(time.Now()) {
				continue
			}

			message := ChatMessage{
				Type:   "chat",
				Author: client.ID,
				Text:   text,
				Time:   time.Now().UTC(),
			}
			data, err := json.Marshal(message)
			if err != nil {
				log.Printf("chat marshal error: %v", err)
				continue
			}

			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			if err := SaveChatMessage(ctx, client.RoomID, message); err != nil {
				log.Printf("chat save error for client %s: %v", client.ID, err)
			}
			cancel()

			hub.BroadcastAll(client.RoomID, websocket.TextMessage, data)
			publishRoomEvent(client.RoomID, data)
		case "lock":
			owner := hub.Lock(client.RoomID, client.ID)
			hub.BroadcastLocked(client.RoomID, owner)
			publishLockEvent(client.RoomID, "lock", owner)
		case "unlock":
			if hub.Unlock(client.RoomID, client.ID) {
				hub.BroadcastUnlocked(client.RoomID)
				publishLockEvent(client.RoomID, "unlock", client.ID)
			}
		case "move", "move_end":
			if !hub.IsOwner(client.RoomID, client.ID) {
				continue
			}
			p := point{
				X: int(math.Round(incoming.X)),
				Y: int(math.Round(incoming.Y)),
			}
			if incoming.Type == "move_end" {
				hub.RecordMove(client.RoomID, client.ID, p)
			}
			hub.TouchLock(client.RoomID, client.ID)
			movePayload, err := json.Marshal(moveMessage{Type: "move", X: p.X, Y: p.Y})
			if err != nil {
				log.Printf("move marshal error: %v", err)
				continue
			}
			hub.Broadcast(client.RoomID, client, websocket.TextMessage, movePayload)
			publishRoomEvent(client.RoomID, movePayload)
		case "undo":
			if p, ok := hub.Undo(client.RoomID, client.ID); ok {
				hub.BroadcastPositionAll(client.RoomID, p)
			}
		case "redo":
			if p, ok := hub.Redo(client.RoomID, client.ID); ok {
				hub.BroadcastPositionAll(client.RoomID, p)
			}
		default:
			hub.Broadcast(client.RoomID, client, messageType, payload)
			if incoming.Type == "moving" || incoming.Type == "stopped" {
				publishRoomEvent(client.RoomID, payload)
			}
		}
	}
}

func pingHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = w.Write([]byte("pong"))
}

func main() {
	port := flag.Int("port", 8080, "HTTP port to listen on")
	flag.Parse()

	if err := ConnectDB(); err != nil {
		log.Fatalf("failed to connect to MongoDB: %v", err)
	}
	defer DisconnectDB()

	if err := ConnectRedis(); err != nil {
		log.Fatalf("failed to connect to Redis: %v", err)
	}
	defer CloseRedis()

	hub := NewHub()
	if err := StartRedisSubscriber(hub); err != nil {
		log.Fatalf("failed to start Redis subscriber: %v", err)
	}
	go hub.StartLockReaper(time.Second)

	http.HandleFunc("/login", loginHandler)
	http.HandleFunc("/api/ping", pingHandler)
	http.HandleFunc("/ws", func(w http.ResponseWriter, r *http.Request) {
		serveWS(hub, w, r)
	})

	addr := fmt.Sprintf(":%d", *port)
	log.Printf("WebSocket server listening on %s", addr)
	if err := http.ListenAndServe(addr, nil); err != nil {
		log.Fatal(err)
	}
}
