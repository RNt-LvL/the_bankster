package verifier

import (
	"crypto/ed25519"
	"errors"
	"fmt"
	"math/big"
)

var (
	ErrEmptySignedMessage       = errors.New("signed message is empty")
	ErrInvalidValidatorSet      = errors.New("validator set is invalid")
	ErrDuplicateValidator       = errors.New("validator identity is duplicated")
	ErrDuplicateSignature       = errors.New("validator signature is duplicated")
	ErrUnknownSigner             = errors.New("signature belongs to an unknown validator")
	ErrInvalidValidatorSignature = errors.New("validator signature is invalid")
	ErrValidatorIDMismatch       = errors.New("validator ID does not match its Ed25519 public key")
	ErrInsufficientWeight        = errors.New("valid signatures do not exceed two thirds of total validator weight")
)

// Validator is one member of a validator set obtained from an independently
// authenticated TON key block. ID must be the canonical 32-byte node_id_short.
type Validator struct {
	ID        [32]byte
	PublicKey ed25519.PublicKey
	Weight    uint64
}

// ValidatorSignature contains a signature over the exact message supplied to
// VerifyWeightedValidatorSignatures. The caller is responsible for constructing
// TON's canonical block-signature message from the block root/file hashes.
type ValidatorSignature struct {
	ValidatorID [32]byte
	Signature   []byte
}

// VerifyWeightedValidatorSignatures checks Ed25519 signatures and requires the
// accumulated signer weight to be strictly greater than 2/3 of total weight.
//
// This is deliberately a primitive: it does not authenticate the validator set,
// verify TON's block-signature message construction, parse a key block, validate
// validator-set transitions, or establish masterchain continuity. Never pass an
// API-supplied validator set here unless its key-block provenance is verified.
func VerifyWeightedValidatorSignatures(message []byte, validators []Validator, signatures []ValidatorSignature) error {
	if len(message) == 0 {
		return ErrEmptySignedMessage
	}
	if len(validators) == 0 || len(signatures) == 0 {
		return ErrInvalidValidatorSet
	}

	byID := make(map[[32]byte]Validator, len(validators))
	totalWeight := new(big.Int)
	for _, validator := range validators {
		if validator.ID == ([32]byte{}) || len(validator.PublicKey) != ed25519.PublicKeySize || validator.Weight == 0 {
			return ErrInvalidValidatorSet
		}
		derivedID, err := TONValidatorNodeID(validator.PublicKey)
		if err != nil {
			return ErrInvalidValidatorSet
		}
		if derivedID != validator.ID {
			return ErrValidatorIDMismatch
		}
		if _, exists := byID[validator.ID]; exists {
			return ErrDuplicateValidator
		}
		byID[validator.ID] = validator
		totalWeight.Add(totalWeight, new(big.Int).SetUint64(validator.Weight))
	}

	seen := make(map[[32]byte]struct{}, len(signatures))
	signedWeight := new(big.Int)
	for _, signature := range signatures {
		if _, exists := seen[signature.ValidatorID]; exists {
			return ErrDuplicateSignature
		}
		seen[signature.ValidatorID] = struct{}{}

		validator, exists := byID[signature.ValidatorID]
		if !exists {
			return ErrUnknownSigner
		}
		if len(signature.Signature) != ed25519.SignatureSize ||
			!ed25519.Verify(validator.PublicKey, message, signature.Signature) {
			return fmt.Errorf("%w: %x", ErrInvalidValidatorSignature, signature.ValidatorID)
		}
		signedWeight.Add(signedWeight, new(big.Int).SetUint64(validator.Weight))
	}

	// TON requires a supermajority: signedWeight * 3 > totalWeight * 2.
	left := new(big.Int).Mul(new(big.Int).Set(signedWeight), big.NewInt(3))
	right := new(big.Int).Mul(new(big.Int).Set(totalWeight), big.NewInt(2))
	if left.Cmp(right) <= 0 {
		return ErrInsufficientWeight
	}
	return nil
}
