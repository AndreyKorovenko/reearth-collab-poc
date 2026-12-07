package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/gorilla/websocket"
	"github.com/redis/go-redis/v9"
)

const (
	redisAddr           = "localhost:6379"
	redisChannelPrefix  = "reearth_room_"
	redisChannelPattern = redisChannelPrefix + "*"
)

var (
	redisClient *redis.Client
	serverID    = newServerID()
)

func newServerID() string {
	var buf [6]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return fmt.Sprintf("server-%d", time.Now().UnixNano())
	}
	return "server-" + hex.EncodeToString(buf[:])
}

type redisEnvelope struct {
	Origin  string          `json:"origin"`
	Payload json.RawMessage `json:"payload"`
}

type redisLockMessage struct {
	Type  string `json:"type"`
	Owner string `json:"owner"`
}

type redisPresenceMessage struct {
	Type  string   `json:"type"`
	Users []string `json:"users"`
}

func publishLockEvent(roomID, eventType, owner string) {
	payload, err := json.Marshal(redisLockMessage{
		Type:  eventType,
		Owner: owner,
	})
	if err != nil {
		log.Printf("redis lock marshal error: %v", err)
		return
	}

	publishRoomEvent(roomID, payload)
}

func publishPresenceEvent(roomID string, users []string) {
	payload, err := json.Marshal(redisPresenceMessage{
		Type:  "presence_update",
		Users: users,
	})
	if err != nil {
		log.Printf("redis presence marshal error: %v", err)
		return
	}

	publishRoomEvent(roomID, payload)
}

func ConnectRedis() error {
	client := redis.NewClient(&redis.Options{Addr: redisAddr})

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := client.Ping(ctx).Err(); err != nil {
		_ = client.Close()
		return fmt.Errorf("redis ping: %w", err)
	}

	redisClient = client
	log.Printf("connected to Redis at %s (server=%s)", redisAddr, serverID)
	return nil
}

func CloseRedis() {
	if redisClient == nil {
		return
	}

	if err := redisClient.Close(); err != nil {
		log.Printf("redis close error: %v", err)
	}
}

func roomChannel(roomID string) string {
	return redisChannelPrefix + roomID
}

func PublishRoomMessage(ctx context.Context, roomID string, payload []byte) error {
	if redisClient == nil {
		return fmt.Errorf("redis client is not initialized")
	}

	envelope, err := json.Marshal(redisEnvelope{
		Origin:  serverID,
		Payload: payload,
	})
	if err != nil {
		return fmt.Errorf("redis envelope marshal: %w", err)
	}

	return redisClient.Publish(ctx, roomChannel(roomID), envelope).Err()
}

func publishRoomEvent(roomID string, payload []byte) {
	if redisClient == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := PublishRoomMessage(ctx, roomID, payload); err != nil {
		log.Printf("redis publish error for room %s: %v", roomID, err)
	}
}

func StartRedisSubscriber(hub *Hub) error {
	if redisClient == nil {
		return fmt.Errorf("redis client is not initialized")
	}

	ctx := context.Background()
	pubsub := redisClient.PSubscribe(ctx, redisChannelPattern)
	if _, err := pubsub.Receive(ctx); err != nil {
		_ = pubsub.Close()
		return fmt.Errorf("redis subscribe: %w", err)
	}

	go func() {
		defer pubsub.Close()

		for message := range pubsub.Channel() {
			handleRedisMessage(hub, message)
		}
	}()

	log.Printf("subscribed to Redis pattern %s", redisChannelPattern)
	return nil
}

func handleRedisMessage(hub *Hub, message *redis.Message) {
	roomID := strings.TrimPrefix(message.Channel, redisChannelPrefix)
	if roomID == "" || roomID == message.Channel {
		return
	}

	var envelope redisEnvelope
	if err := json.Unmarshal([]byte(message.Payload), &envelope); err != nil {
		log.Printf("redis message decode error on %s: %v", message.Channel, err)
		return
	}

	var event struct {
		Type  string   `json:"type"`
		Owner string   `json:"owner"`
		Users []string `json:"users"`
	}
	if err := json.Unmarshal(envelope.Payload, &event); err != nil {
		log.Printf("redis payload decode error on %s: %v", message.Channel, err)
		return
	}

	switch event.Type {
	case "lock":
		if event.Owner == "" {
			return
		}
		if hub.ApplyRemoteLock(roomID, event.Owner) {
			hub.BroadcastLocked(roomID, event.Owner)
		}
		return
	case "unlock":
		if hub.ApplyRemoteUnlock(roomID, event.Owner) {
			hub.BroadcastUnlocked(roomID)
		}
		return
	case "presence_update":
		if envelope.Origin == serverID {
			return
		}
		hub.SetRemotePresence(roomID, envelope.Origin, event.Users)
		hub.BroadcastPresenceFromRemote(roomID)
		return
	}

	if envelope.Origin == serverID {
		return
	}

	if event.Type == "move" {
		hub.TouchCurrentLock(roomID)
	}

	hub.BroadcastAll(roomID, websocket.TextMessage, []byte(envelope.Payload))
}
