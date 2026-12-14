package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
)

func TestTrustedCheckpointAcceptsAuthenticatedZeroState(t *testing.T) {
	checkpoint := TrustedCheckpoint{
		Network: "ton-testnet",
		Block: ton.BlockIDExt{
			Workchain: -1,
			Shard: -9223372036854775808,
			SeqNo: 0,
			RootHash: make([]byte, 32),
			FileHash: make([]byte, 32),
		},
	}
	if err := checkpoint.Validate("ton-testnet"); err != nil {
		t.Fatalf("valid zero-state checkpoint rejected: %v", err)
	}
}

func TestTrustedCheckpointRejectsMalformedZeroState(t *testing.T) {
	checkpoint := TrustedCheckpoint{
		Network: "ton-testnet",
		Block: ton.BlockIDExt{
			Workchain: -1,
			Shard: -9223372036854775808,
			SeqNo: 0,
			RootHash: make([]byte, 31),
			FileHash: make([]byte, 32),
		},
	}
	if err := checkpoint.Validate("ton-testnet"); !errors.Is(err, ErrInvalidTrustedCheckpoint) {
		t.Fatalf("expected invalid checkpoint, got %v", err)
	}
}
