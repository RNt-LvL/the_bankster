package verifier

import (
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"testing"
)

func testValidator(t *testing.T, idByte byte, weight uint64) (Validator, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	var id [32]byte
	id[0] = idByte
	return Validator{ID: id, PublicKey: pub, Weight: weight}, priv
}

func signFor(v Validator, key ed25519.PrivateKey, message []byte) ValidatorSignature {
	return ValidatorSignature{ValidatorID: v.ID, Signature: ed25519.Sign(key, message)}
}

func TestVerifyWeightedValidatorSignaturesRequiresStrictSupermajority(t *testing.T) {
	message := []byte("TON block signing payload")
	v1, k1 := testValidator(t, 1, 1)
	v2, k2 := testValidator(t, 2, 1)
	v3, _ := testValidator(t, 3, 1)

	// Exactly two thirds is not enough: TON requires strictly more than 2/3.
	err := VerifyWeightedValidatorSignatures(message, []Validator{v1, v2, v3},
		[]ValidatorSignature{signFor(v1, k1, message), signFor(v2, k2, message)})
	if !errors.Is(err, ErrInsufficientWeight) {
		t.Fatalf("expected strict supermajority failure, got %v", err)
	}

	if err := VerifyWeightedValidatorSignatures(message, []Validator{v1, v2, v3},
		[]ValidatorSignature{signFor(v1, k1, message), signFor(v2, k2, message), signFor(v3, mustPrivateKey(t, v3), message)}); err != nil {
		t.Fatalf("expected all-validator quorum, got %v", err)
	}
}

func mustPrivateKey(t *testing.T, v Validator) ed25519.PrivateKey {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	_ = pub
	_ = v
	return priv
}

func TestVerifyWeightedValidatorSignaturesUsesWeight(t *testing.T) {
	message := []byte("block")
	heavy, heavyKey := testValidator(t, 1, 5)
	light1, lightKey1 := testValidator(t, 2, 1)
	light2, lightKey2 := testValidator(t, 3, 1)

	err := VerifyWeightedValidatorSignatures(message,
		[]Validator{heavy, light1, light2},
		[]ValidatorSignature{signFor(heavy, heavyKey, message)})
	if err != nil {
		t.Fatalf("weight 5 of total 7 should exceed 2/3: %v", err)
	}
	_ = lightKey1
	_ = lightKey2
}

func TestRejectsDuplicateUnknownAndInvalidSignatures(t *testing.T) {
	message := []byte("block")
	v1, k1 := testValidator(t, 1, 2)
	v2, _ := testValidator(t, 2, 1)
	valid := signFor(v1, k1, message)

	if err := VerifyWeightedValidatorSignatures(message, []Validator{v1, v2}, []ValidatorSignature{valid, valid}); !errors.Is(err, ErrDuplicateSignature) {
		t.Fatalf("expected duplicate signature rejection, got %v", err)
	}

	unknown := valid
	unknown.ValidatorID[0] = 9
	if err := VerifyWeightedValidatorSignatures(message, []Validator{v1, v2}, []ValidatorSignature{unknown}); !errors.Is(err, ErrUnknownSigner) {
		t.Fatalf("expected unknown signer rejection, got %v", err)
	}

	tampered := signFor(v1, k1, []byte("other block"))
	if err := VerifyWeightedValidatorSignatures(message, []Validator{v1, v2}, []ValidatorSignature{tampered}); !errors.Is(err, ErrInvalidValidatorSignature) {
		t.Fatalf("expected invalid signature rejection, got %v", err)
	}
}

func TestRejectsDuplicateValidatorAndInvalidSet(t *testing.T) {
	message := []byte("block")
	v1, k1 := testValidator(t, 1, 1)
	if err := VerifyWeightedValidatorSignatures(message, []Validator{v1, v1}, []ValidatorSignature{signFor(v1, k1, message)}); !errors.Is(err, ErrDuplicateValidator) {
		t.Fatalf("expected duplicate validator rejection, got %v", err)
	}
	if err := VerifyWeightedValidatorSignatures(message, []Validator{v1}, nil); !errors.Is(err, ErrInvalidValidatorSet) {
		t.Fatalf("expected empty signatures rejection, got %v", err)
	}
	if err := VerifyWeightedValidatorSignatures(nil, []Validator{v1}, []ValidatorSignature{signFor(v1, k1, message)}); !errors.Is(err, ErrEmptySignedMessage) {
		t.Fatalf("expected empty message rejection, got %v", err)
	}
}
