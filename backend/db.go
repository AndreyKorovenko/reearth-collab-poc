package main

import (
	"context"
	"fmt"
	"log"
	"time"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"go.mongodb.org/mongo-driver/mongo/readpref"
)

const (
	mongoURI        = "mongodb://localhost:27017"
	mongoDBName     = "reearth_poc"
	mongoCollection = "messages"
)

var (
	mongoClient        *mongo.Client
	messagesCollection *mongo.Collection
)

type chatDocument struct {
	Room   string    `bson:"room"`
	Type   string    `bson:"type"`
	Author string    `bson:"author"`
	Text   string    `bson:"text"`
	Time   time.Time `bson:"time"`
}

func ConnectDB() error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	client, err := mongo.Connect(ctx, options.Client().ApplyURI(mongoURI))
	if err != nil {
		return fmt.Errorf("mongo connect: %w", err)
	}

	if err := client.Ping(ctx, readpref.Primary()); err != nil {
		_ = client.Disconnect(context.Background())
		return fmt.Errorf("mongo ping: %w", err)
	}

	mongoClient = client
	messagesCollection = client.Database(mongoDBName).Collection(mongoCollection)

	log.Printf("connected to MongoDB at %s (db=%s, collection=%s)", mongoURI, mongoDBName, mongoCollection)
	return nil
}

func DisconnectDB() {
	if mongoClient == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := mongoClient.Disconnect(ctx); err != nil {
		log.Printf("mongo disconnect error: %v", err)
	}
}

func SaveChatMessage(ctx context.Context, roomID string, message ChatMessage) error {
	if messagesCollection == nil {
		return fmt.Errorf("mongo collection is not initialized")
	}

	_, err := messagesCollection.InsertOne(ctx, chatDocument{
		Room:   roomID,
		Type:   message.Type,
		Author: message.Author,
		Text:   message.Text,
		Time:   message.Time,
	})

	return err
}

func LoadChatHistory(ctx context.Context, roomID string) ([]ChatMessage, error) {
	if messagesCollection == nil {
		return []ChatMessage{}, nil
	}

	opts := options.Find().
		SetSort(bson.D{{Key: "time", Value: -1}, {Key: "_id", Value: -1}}).
		SetLimit(maxChatHistory)

	cursor, err := messagesCollection.Find(ctx, bson.M{"room": roomID}, opts)
	if err != nil {
		return nil, err
	}
	defer cursor.Close(ctx)

	messages := make([]ChatMessage, 0, maxChatHistory)
	for cursor.Next(ctx) {
		var doc chatDocument
		if err := cursor.Decode(&doc); err != nil {
			return nil, err
		}

		messages = append(messages, ChatMessage{
			Type:   doc.Type,
			Author: doc.Author,
			Text:   doc.Text,
			Time:   doc.Time,
		})
	}
	if err := cursor.Err(); err != nil {
		return nil, err
	}

	for i, j := 0, len(messages)-1; i < j; i, j = i+1, j-1 {
		messages[i], messages[j] = messages[j], messages[i]
	}

	return messages, nil
}
