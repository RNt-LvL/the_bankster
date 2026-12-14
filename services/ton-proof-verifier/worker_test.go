package verifier

import (
	"errors"
	"testing"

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
