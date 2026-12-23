package verifier

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/xssnick/tonutils-go/liteclient"
	"github.com/xssnick/tonutils-go/ton"
)

var (
	ErrCheckpointConfigMismatch = errors.New("stored TON checkpoint does not match the configured network init_block")
	ErrStaleMasterchainHead     = errors.New("TON masterchain head timestamp is stale or in the future")
	ErrMasterchainHeadBeforeCheckpoint = errors.New("TON masterchain head is older than or conflicts with the pinned checkpoint")
)

const (
	maxMasterchainHeadAge = 5 * time.Minute
	maxMasterchainFutureSkew = 30 * time.Second
)

// ValidateCheckpointAgainstGlobalConfig ensures the database trust anchor is
// exactly the validator.init_block published in the selected network config.
// It never writes or seeds a checkpoint. A mismatch requires operator review.
func ValidateCheckpointAgainstGlobalConfig(checkpoint TrustedCheckpoint, network string, config *liteclient.GlobalConfig) error {
	if config == nil || network != tonTestnetNetwork {
		return ErrCheckpointConfigMismatch
	}
	if err := checkpoint.Validate(network); err != nil {
		return err
	}
	init := config.Validator.InitBlock
	if init.Workchain != checkpoint.Block.Workchain ||
		init.Shard != checkpoint.Block.Shard ||
		init.SeqNo != checkpoint.Block.SeqNo ||
		len(init.RootHash) != 32 || len(init.FileHash) != 32 ||
		!equalWorkerBytes(init.RootHash, checkpoint.Block.RootHash) ||
		!equalWorkerBytes(init.FileHash, checkpoint.Block.FileHash) {
		return ErrCheckpointConfigMismatch
	}
	return nil
}

// CheckCurrentMasterchain asks the secure TON API client for the current
// masterchain head. tonutils-go verifies the proof chain back to the pinned
// checkpoint supplied when this client was constructed.
func (c *ProofCheckedLiteClient) CheckCurrentMasterchain(ctx context.Context) (*ton.BlockIDExt, error) {
	if c == nil || c.api == nil || c.network != tonTestnetNetwork {
		return nil, ErrCheckpointStoreUnavailable
	}
	block, err := c.api.CurrentMasterchainInfo(ctx)
	if err != nil {
		return nil, fmt.Errorf("verify TON masterchain from trusted checkpoint: %w", err)
	}
	if block == nil || block.Workchain != -1 || block.Shard != -9223372036854775808 ||
		block.SeqNo == 0 || len(block.RootHash) != 32 || len(block.FileHash) != 32 {
		return nil, ErrInvalidProvedAccountHistory
	}

	// tonutils-go's secure CurrentMasterchainInfo can skip proof verification
	// when a server returns a block at or below its internally cached trusted
	// seqno. Re-verify every advancing head from our immutable operator pin.
	if err := validateHeadAgainstCheckpoint(*block, c.checkpoint); err != nil {
		return nil, err
	}
	if block.SeqNo > c.checkpoint.SeqNo {
		if err := c.api.VerifyProofChain(ctx, &c.checkpoint, block); err != nil {
			return nil, fmt.Errorf("re-verify masterchain proof from pinned checkpoint: %w", err)
		}
	}

	// Authenticate the header against this block's root hash, then enforce a
	// wall-clock freshness bound so an old but valid head is not called current.
	header, err := c.api.GetBlockHeader(ctx, block)
	if err != nil {
		return nil, fmt.Errorf("load authenticated TON masterchain header: %w", err)
	}
	if header == nil || header.NotMaster || header.SeqNo != block.SeqNo {
		return nil, ErrInvalidProvedAccountHistory
	}
	if err := validateMasterchainHeadTime(header.GenUtime, time.Now()); err != nil {
		return nil, err
	}
	return block, nil
}

func validateHeadAgainstCheckpoint(head, checkpoint ton.BlockIDExt) error {
	if head.Workchain != checkpoint.Workchain || head.Shard != checkpoint.Shard ||
		head.SeqNo < checkpoint.SeqNo {
		return ErrMasterchainHeadBeforeCheckpoint
	}
	if head.SeqNo == checkpoint.SeqNo &&
		(!equalWorkerBytes(head.RootHash, checkpoint.RootHash) || !equalWorkerBytes(head.FileHash, checkpoint.FileHash)) {
		return ErrMasterchainHeadBeforeCheckpoint
	}
	return nil
}

func validateMasterchainHeadTime(genUtime uint32, now time.Time) error {
	if genUtime == 0 {
		return ErrStaleMasterchainHead
	}
	generatedAt := time.Unix(int64(genUtime), 0)
	if generatedAt.After(now.Add(maxMasterchainFutureSkew)) || now.Sub(generatedAt) > maxMasterchainHeadAge {
		return fmt.Errorf("%w: generated_at=%s now=%s", ErrStaleMasterchainHead, generatedAt.UTC().Format(time.RFC3339), now.UTC().Format(time.RFC3339))
	}
	return nil
}

func equalWorkerBytes(a, b []byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
