package verifier

import (
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"errors"
)

var (
	ErrInvalidBlockHash = errors.New("TON block root and file hashes must each be 32-byte hexadecimal")
	ErrInvalidPublicKey = errors.New("TON validator public key must be 32 bytes")
)

var (
	tonBlockSignatureTag = [4]byte{0x70, 0x6e, 0x0b, 0xc5}
	tonEd25519KeyTag      = [4]byte{0x48, 0x13, 0xb4, 0xc6}
)

// TONBlockSignatureMessage returns the canonical 68-byte TON block-signature
// payload: the 0x706e0bc5 domain tag, 32-byte block root hash, and 32-byte
// serialized block file hash. Ed25519 signs these bytes directly.
func TONBlockSignatureMessage(rootHashHex, fileHashHex string) ([]byte, error) {
	rootHash, err := hex.DecodeString(rootHashHex)
	if err != nil || len(rootHash) != 32 {
		return nil, ErrInvalidBlockHash
	}
	fileHash, err := hex.DecodeString(fileHashHex)
	if err != nil || len(fileHash) != 32 {
		return nil, ErrInvalidBlockHash
	}
	message := make([]byte, 0, 68)
	message = append(message, tonBlockSignatureTag[:]...)
	message = append(message, rootHash...)
	message = append(message, fileHash...)
	return message, nil
}

// TONValidatorNodeID derives node_id_short as SHA256 of the TL-serialized
// pub.ed25519 constructor (0x4813b4c6) and the 32-byte Ed25519 public key.
func TONValidatorNodeID(publicKey ed25519.PublicKey) ([32]byte, error) {
	var zero [32]byte
	if len(publicKey) != ed25519.PublicKeySize {
		return zero, ErrInvalidPublicKey
	}
	serialized := make([]byte, 0, 36)
	serialized = append(serialized, tonEd25519KeyTag[:]...)
	serialized = append(serialized, publicKey...)
	return sha256.Sum256(serialized), nil
}
