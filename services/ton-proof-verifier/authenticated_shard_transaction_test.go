package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/ton"
)

func TestVerifyTransactionAgainstAuthenticatedMasterchainRejectsMissingProofInputs(t *testing.T) {
	destination := address.NewAddress(0, 0, make([]byte, 32))
	master := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 1, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	shard := &ton.BlockIDExt{Workchain: 0, Shard: -9223372036854775808, SeqNo: 1, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	if err := VerifyTransactionAgainstAuthenticatedMasterchain(master, shard, nil, nil, destination, make([]byte, 32), 1); !errors.Is(err, ErrInvalidAuthenticatedShardProof) {
		t.Fatalf("expected missing proof rejection, got %v", err)
	}
}

func TestVerifyTransactionAgainstAuthenticatedMasterchainRejectsMalformedBlockIDs(t *testing.T) {
	destination := address.NewAddress(0, 0, make([]byte, 32))
	master := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 1, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	shard := &ton.BlockIDExt{Workchain: 0, Shard: 0, SeqNo: 1, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	proof := []*cell.Cell{}
	_ = proof
	if err := VerifyTransactionAgainstAuthenticatedMasterchain(master, shard, nil, nil, destination, make([]byte, 32), 1); !errors.Is(err, ErrInvalidAuthenticatedShardProof) {
		t.Fatalf("expected malformed shard id rejection, got %v", err)
	}
}
