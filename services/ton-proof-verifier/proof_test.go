package verifier

import (
	"encoding/base64"
	"encoding/hex"
	"errors"
	"strings"
	"testing"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

func makeProof(t *testing.T, value uint64) (string, string) {
	t.Helper()
	body := cell.BeginCell().MustStoreUInt(value, 32).EndCell()
	proof, err := cell.CreateMerkleProof(body)
	if err != nil {
		t.Fatalf("create Merkle proof: %v", err)
	}
	boc := proof.ToBOCWithOptions(cell.BOCSerializeOptions{WithCRC32C: true})
	return base64.StdEncoding.EncodeToString(boc), hex.EncodeToString(body.Hash())
}

func TestDecodeSingleRootProofBOC(t *testing.T) {
	proof, _ := makeProof(t, 42)
	root, err := DecodeSingleRootProofBOC(proof)
	if err != nil || root == nil {
		t.Fatalf("expected one decoded proof root, got root=%v err=%v", root, err)
	}
}

func TestDecodeSingleRootProofBOCRejectsInvalidAndOversizedInput(t *testing.T) {
	if _, err := DecodeSingleRootProofBOC(""); !errors.Is(err, ErrEmptyProof) {
		t.Fatalf("expected empty proof error, got %v", err)
	}
	if _, err := DecodeSingleRootProofBOC("not base64!"); !errors.Is(err, ErrInvalidProofBOC) {
		t.Fatalf("expected malformed base64 error, got %v", err)
	}
	if _, err := DecodeSingleRootProofBOC(strings.Repeat("A", base64.StdEncoding.EncodedLen(MaxProofBOCBytes)+8)); !errors.Is(err, ErrProofTooLarge) {
		t.Fatalf("expected size limit error, got %v", err)
	}
}

func TestVerifyMerkleProofAgainstTrustedRoot(t *testing.T) {
	proof, root := makeProof(t, 42)
	if err := VerifyMerkleProofAgainstTrustedRoot(proof, root); err != nil {
		t.Fatalf("expected valid proof, got %v", err)
	}
}

func TestRejectsProofAgainstDifferentRoot(t *testing.T) {
	proof, _ := makeProof(t, 42)
	_, wrongRoot := makeProof(t, 43)
	if err := VerifyMerkleProofAgainstTrustedRoot(proof, wrongRoot); !errors.Is(err, ErrMerkleProofCheck) {
		t.Fatalf("expected Merkle mismatch, got %v", err)
	}
}

func TestRejectsMalformedInputsAndEnforcesLimits(t *testing.T) {
	if err := VerifyMerkleProofAgainstTrustedRoot("", strings.Repeat("0", 64)); !errors.Is(err, ErrEmptyProof) {
		t.Fatalf("expected empty proof error, got %v", err)
	}
	if err := VerifyMerkleProofAgainstTrustedRoot("AA==", "bad"); !errors.Is(err, ErrInvalidRootHash) {
		t.Fatalf("expected invalid root hash, got %v", err)
	}
	if err := VerifyMerkleProofAgainstTrustedRoot("not base64!", strings.Repeat("0", 64)); !errors.Is(err, ErrInvalidProofBOC) {
		t.Fatalf("expected invalid BOC error, got %v", err)
	}
	if err := VerifyMerkleProofAgainstTrustedRoot(strings.Repeat("A", base64.StdEncoding.EncodedLen(MaxProofBOCBytes)+8), strings.Repeat("0", 64)); !errors.Is(err, ErrProofTooLarge) {
		t.Fatalf("expected size limit error, got %v", err)
	}
}
