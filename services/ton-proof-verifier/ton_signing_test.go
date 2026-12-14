package verifier

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"testing"
)

func TestTONBlockSignatureMessage(t *testing.T) {
	root := make([]byte, 32)
	file := make([]byte, 32)
	root[0], file[31] = 0xaa, 0xbb
	message, err := TONBlockSignatureMessage(hex.EncodeToString(root), hex.EncodeToString(file))
	if err != nil {
		t.Fatal(err)
	}
	if len(message) != 68 || hex.EncodeToString(message[:4]) != "706e0bc5" ||
		hex.EncodeToString(message[4:36]) != hex.EncodeToString(root) ||
		hex.EncodeToString(message[36:]) != hex.EncodeToString(file) {
		t.Fatalf("unexpected TON block signature payload: %x", message)
	}
	if _, err := TONBlockSignatureMessage("bad", hex.EncodeToString(file)); err != ErrInvalidBlockHash {
		t.Fatalf("expected invalid block hash error, got %v", err)
	}
}

func TestTONValidatorNodeID(t *testing.T) {
	publicKey, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id, err := TONValidatorNodeID(publicKey)
	if err != nil {
		t.Fatal(err)
	}
	if id == ([32]byte{}) {
		t.Fatal("expected derived node ID")
	}
	if _, err := TONValidatorNodeID(publicKey[:10]); err != ErrInvalidPublicKey {
		t.Fatalf("expected invalid public key error, got %v", err)
	}
}
