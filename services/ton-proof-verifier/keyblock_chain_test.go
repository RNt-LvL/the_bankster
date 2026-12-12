package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
)

func validCheckpoint() TrustedCheckpoint {
	return TrustedCheckpoint{
		Network: "ton-testnet",
		Block: ton.BlockIDExt{
			Workchain: -1,
			Shard: -9223372036854775808,
			SeqNo: 100,
			RootHash: make([]byte, 32),
			FileHash: make([]byte, 32),
		},
	}
}

func TestTrustedCheckpointRequiresExplicitNetworkAndMasterchainIdentity(t *testing.T) {
	checkpoint := validCheckpoint()
	if err := checkpoint.Validate("ton-testnet"); err != nil {
		t.Fatalf("valid checkpoint rejected: %v", err)
	}
	if err := checkpoint.Validate("ton-mainnet"); !errors.Is(err, ErrUntrustedNetwork) {
		t.Fatalf("expected network mismatch, got %v", err)
	}
	checkpoint.Network = ""
	if err := checkpoint.Validate("ton-testnet"); !errors.Is(err, ErrUntrustedNetwork) {
		t.Fatalf("expected empty network rejection, got %v", err)
	}
	checkpoint = validCheckpoint()
	checkpoint.Block.Workchain = 0
	if err := checkpoint.Validate("ton-testnet"); !errors.Is(err, ErrInvalidTrustedCheckpoint) {
		t.Fatalf("expected non-masterchain rejection, got %v", err)
	}
	checkpoint = validCheckpoint()
	checkpoint.Block.RootHash = nil
	if err := checkpoint.Validate("ton-testnet"); !errors.Is(err, ErrInvalidTrustedCheckpoint) {
		t.Fatalf("expected missing root hash rejection, got %v", err)
	}
}

func TestForwardKeyBlockLinkRejectsMissingOrMalformedInputs(t *testing.T) {
	if err := VerifyForwardKeyBlockLink(nil, nil, nil, nil, nil); !errors.Is(err, ErrInvalidKeyBlockLink) {
		t.Fatalf("expected missing input rejection, got %v", err)
	}
	source := &ton.BlockIDExt{
		Workchain: -1, Shard: -9223372036854775808, SeqNo: 100,
		RootHash: make([]byte, 32), FileHash: make([]byte, 32),
	}
	target := &ton.BlockIDExt{
		Workchain: -1, Shard: -9223372036854775808, SeqNo: 100,
		RootHash: make([]byte, 32), FileHash: make([]byte, 32),
	}
	if err := VerifyForwardKeyBlockLink(source, target, nil, nil, struct{}{}); !errors.Is(err, ErrInvalidKeyBlockLink) {
		t.Fatalf("expected non-advancing block rejection, got %v", err)
	}
	target.SeqNo = 101
	target.Workchain = 0
	if err := VerifyForwardKeyBlockLink(source, target, nil, nil, struct{}{}); !errors.Is(err, ErrInvalidKeyBlockLink) {
		t.Fatalf("expected non-masterchain target rejection, got %v", err)
	}
}

func TestForwardKeyBlockFromCheckpointBindsNetworkAndAdvancingTarget(t *testing.T) {
	checkpoint := validCheckpoint()
	target := &ton.BlockIDExt{
		Workchain: -1,
		Shard: -9223372036854775808,
		SeqNo: checkpoint.Block.SeqNo + 1,
		RootHash: make([]byte, 32),
		FileHash: make([]byte, 32),
	}
	if err := VerifyForwardKeyBlockFromCheckpoint(checkpoint, "ton-mainnet", target, nil, nil, struct{}{}); !errors.Is(err, ErrUntrustedNetwork) {
		t.Fatalf("expected network binding rejection, got %v", err)
	}
	if err := VerifyForwardKeyBlockFromCheckpoint(checkpoint, "ton-testnet", target, nil, nil, struct{}{}); !errors.Is(err, ErrInvalidKeyBlockLink) {
		t.Fatalf("expected missing proof rejection, got %v", err)
	}
	target.SeqNo = checkpoint.Block.SeqNo
	if err := VerifyForwardKeyBlockFromCheckpoint(checkpoint, "ton-testnet", target, nil, nil, struct{}{}); !errors.Is(err, ErrInvalidKeyBlockLink) {
		t.Fatalf("expected non-advancing target rejection, got %v", err)
	}
}
