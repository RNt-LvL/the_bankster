package verifier

import (
	"errors"
	"testing"
	"time"

	"github.com/xssnick/tonutils-go/liteclient"
)

func TestValidateCheckpointAgainstGlobalConfig(t *testing.T) {
	checkpoint := validCheckpoint()
	checkpoint.Block.SeqNo = 58834988
	for i := range checkpoint.Block.RootHash {
		checkpoint.Block.RootHash[i] = 0x11
		checkpoint.Block.FileHash[i] = 0x22
	}
	config := &liteclient.GlobalConfig{}
	config.Validator.InitBlock.Workchain = -1
	config.Validator.InitBlock.Shard = -9223372036854775808
	config.Validator.InitBlock.SeqNo = 58834988
	config.Validator.InitBlock.RootHash = append([]byte(nil), checkpoint.Block.RootHash...)
	config.Validator.InitBlock.FileHash = append([]byte(nil), checkpoint.Block.FileHash...)

	if err := ValidateCheckpointAgainstGlobalConfig(checkpoint, tonTestnetNetwork, config); err != nil {
		t.Fatalf("expected matching checkpoint: %v", err)
	}

	config.Validator.InitBlock.RootHash[0] ^= 0xff
	if err := ValidateCheckpointAgainstGlobalConfig(checkpoint, tonTestnetNetwork, config); !errors.Is(err, ErrCheckpointConfigMismatch) {
		t.Fatalf("expected mismatch error, got %v", err)
	}
}

func TestValidateCheckpointAgainstGlobalConfigRejectsWrongNetworkAndMissingConfig(t *testing.T) {
	checkpoint := validCheckpoint()
	if err := ValidateCheckpointAgainstGlobalConfig(checkpoint, "ton-mainnet", &liteclient.GlobalConfig{}); !errors.Is(err, ErrCheckpointConfigMismatch) {
		t.Fatalf("expected wrong-network rejection, got %v", err)
	}
	if err := ValidateCheckpointAgainstGlobalConfig(checkpoint, tonTestnetNetwork, nil); !errors.Is(err, ErrCheckpointConfigMismatch) {
		t.Fatalf("expected missing-config rejection, got %v", err)
	}
}

func TestValidateMasterchainHeadTime(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	tests := []struct {
		name string
		genUtime uint32
		wantErr bool
	}{
		{name: "fresh", genUtime: uint32(now.Add(-time.Minute).Unix())},
		{name: "at maximum age", genUtime: uint32(now.Add(-maxMasterchainHeadAge).Unix())},
		{name: "stale", genUtime: uint32(now.Add(-maxMasterchainHeadAge-time.Second).Unix()), wantErr: true},
		{name: "future within skew", genUtime: uint32(now.Add(maxMasterchainFutureSkew).Unix())},
		{name: "future beyond skew", genUtime: uint32(now.Add(maxMasterchainFutureSkew+time.Second).Unix()), wantErr: true},
		{name: "zero timestamp", genUtime: 0, wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateMasterchainHeadTime(tt.genUtime, now)
			if (err != nil) != tt.wantErr {
				t.Fatalf("validateMasterchainHeadTime() error = %v, wantErr %v", err, tt.wantErr)
			}
			if tt.wantErr && !errors.Is(err, ErrStaleMasterchainHead) {
				t.Fatalf("expected ErrStaleMasterchainHead, got %v", err)
			}
		})
	}
}

func TestValidateHeadAgainstCheckpoint(t *testing.T) {
	checkpoint := validCheckpoint().Block
	head := checkpoint
	head.SeqNo++
	if err := validateHeadAgainstCheckpoint(head, checkpoint); err != nil {
		t.Fatalf("expected advancing head to pass: %v", err)
	}
	if err := validateHeadAgainstCheckpoint(checkpoint, checkpoint); err != nil {
		t.Fatalf("expected exact checkpoint identity to pass: %v", err)
	}
	older := checkpoint
	older.SeqNo--
	if err := validateHeadAgainstCheckpoint(older, checkpoint); !errors.Is(err, ErrMasterchainHeadBeforeCheckpoint) {
		t.Fatalf("expected older head rejection, got %v", err)
	}
	conflicting := checkpoint
	conflicting.RootHash = append([]byte(nil), checkpoint.RootHash...)
	conflicting.RootHash[0] ^= 0xff
	if err := validateHeadAgainstCheckpoint(conflicting, checkpoint); !errors.Is(err, ErrMasterchainHeadBeforeCheckpoint) {
		t.Fatalf("expected same-seqno conflicting identity rejection, got %v", err)
	}
}

func TestValidateCheckpointAgainstGlobalConfigRejectsUnprovisionedCheckpoint(t *testing.T) {
	// A row with no usable block identity must never be treated as an
	// operator-approved trust anchor, even when the network name is present.
	checkpoint := TrustedCheckpoint{Network: tonTestnetNetwork}
	config := &liteclient.GlobalConfig{}
	config.Validator.InitBlock.Workchain = -1
	config.Validator.InitBlock.Shard = -9223372036854775808
	config.Validator.InitBlock.SeqNo = 1
	config.Validator.InitBlock.RootHash = make([]byte, 32)
	config.Validator.InitBlock.FileHash = make([]byte, 32)

	if err := ValidateCheckpointAgainstGlobalConfig(checkpoint, tonTestnetNetwork, config); !errors.Is(err, ErrInvalidTrustedCheckpoint) {
		t.Fatalf("expected unprovisioned checkpoint rejection, got %v", err)
	}
}
