package verifier

import (
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

const (
	// MaxProofBOCBytes bounds untrusted proof payloads before parsing.
	MaxProofBOCBytes = 1 << 20
	// MaxProofCells bounds the number of cells materialized from an untrusted BOC.
	MaxProofCells = 4096
)

var (
	ErrEmptyProof       = errors.New("proof BOC is empty")
	ErrProofTooLarge    = errors.New("proof BOC exceeds the size limit")
	ErrInvalidRootHash  = errors.New("trusted root hash must be 32-byte hexadecimal")
	ErrInvalidProofBOC  = errors.New("proof BOC is invalid")
	ErrUnexpectedRoots  = errors.New("proof BOC must contain exactly one root")
	ErrMerkleProofCheck = errors.New("Merkle proof does not match the trusted root")
)

// DecodeSingleRootProofBOC strictly decodes one base64-encoded TON BOC root.
// It bounds both the encoded and decoded payload before parsing and limits the
// number of materialized cells. Callers must still authenticate the root and
// apply the proof-specific verifier; successful decoding is not authentication.
func DecodeSingleRootProofBOC(encodedBOC string) (*cell.Cell, error) {
	if encodedBOC == "" {
		return nil, ErrEmptyProof
	}
	if len(encodedBOC) > base64.StdEncoding.EncodedLen(MaxProofBOCBytes)+4 {
		return nil, ErrProofTooLarge
	}

	boc, err := base64.StdEncoding.Strict().DecodeString(encodedBOC)
	if err != nil {
		return nil, fmt.Errorf("%w: base64 decode failed", ErrInvalidProofBOC)
	}
	if len(boc) == 0 {
		return nil, ErrEmptyProof
	}
	if len(boc) > MaxProofBOCBytes {
		return nil, ErrProofTooLarge
	}

	roots, err := cell.FromBOCMultiRootWithOptions(boc, cell.BOCParseOptions{
		TrustedHashes: false,
		MaxCells:      MaxProofCells,
	})
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidProofBOC, err)
	}
	if len(roots) != 1 {
		return nil, ErrUnexpectedRoots
	}
	return roots[0], nil
}

// VerifyMerkleProofAgainstTrustedRoot validates a TON Merkle-proof cell against
// a 32-byte root hash that the caller has already authenticated independently.
//
// IMPORTANT: this function verifies only the Merkle cell commitment. It does
// not authenticate a masterchain block, validator set, shard commitment,
// transaction inclusion, transaction semantics, or deposit amount. Its result
// must never be treated as TON finality or as authorization to credit funds.
func VerifyMerkleProofAgainstTrustedRoot(encodedBOC, trustedRootHash string) error {
	rootHash, err := hex.DecodeString(trustedRootHash)
	if err != nil || len(rootHash) != 32 {
		return ErrInvalidRootHash
	}

	root, err := DecodeSingleRootProofBOC(encodedBOC)
	if err != nil {
		return err
	}
	if err := cell.CheckProof(root, rootHash); err != nil {
		return fmt.Errorf("%w: %v", ErrMerkleProofCheck, err)
	}
	return nil
}
