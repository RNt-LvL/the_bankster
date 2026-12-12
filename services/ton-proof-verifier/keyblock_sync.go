package verifier

import (
	"bytes"
	"context"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var (
	ErrCheckpointStoreUnavailable = errors.New("TON checkpoint store is unavailable")
	ErrCheckpointConflict = errors.New("TON checkpoint changed during synchronization")
	ErrKeyBlockChainDiscontinuity = errors.New("TON key-block proof chain is discontinuous")
)

// KeyBlockLink contains one cryptographic transition. Source must equal the
// checkpoint accepted immediately before this link; Target must be a later
// masterchain key block. Proof material is supplied by the caller.
type KeyBlockLink struct {
	Source *ton.BlockIDExt
	Target *ton.BlockIDExt
	SourceBlockProof *cell.Cell
	TargetBlockProof *cell.Cell
	Signatures any
}

// KeyBlockCheckpointStore must persist checkpoints durably and implement
// CompareAndSwap atomically. The CAS must compare network, seqno, root hash,
// and file hash; a plain last-write-wins update is not safe.
type KeyBlockCheckpointStore interface {
	Load(ctx context.Context, network string) (TrustedCheckpoint, error)
	CompareAndSwap(ctx context.Context, expected TrustedCheckpoint, next TrustedCheckpoint) error
}

// AdvanceKeyBlockCheckpoint verifies a complete ordered batch of forward
// key-block links from the currently persisted operator-pinned checkpoint.
// It writes only the final checkpoint, and only after every link verifies.
// The store must provide durable atomic CAS semantics to prevent concurrent
// workers from overwriting one another. This function does not implement a
// fork-choice rule; callers must stop and require operator review on conflicts.
func AdvanceKeyBlockCheckpoint(
	ctx context.Context,
	store KeyBlockCheckpointStore,
	network string,
	links []KeyBlockLink,
) (TrustedCheckpoint, error) {
	return advanceKeyBlockCheckpoint(ctx, store, network, links, func(source, target *ton.BlockIDExt, sourceProof, targetProof *cell.Cell, signatures any) error {
		return VerifyForwardKeyBlockLink(source, target, sourceProof, targetProof, signatures)
	})
}

type keyBlockLinkVerifier func(source, target *ton.BlockIDExt, sourceProof, targetProof *cell.Cell, signatures any) error

func advanceKeyBlockCheckpoint(
	ctx context.Context,
	store KeyBlockCheckpointStore,
	network string,
	links []KeyBlockLink,
	verify keyBlockLinkVerifier,
) (TrustedCheckpoint, error) {
	if store == nil || verify == nil || network == "" || len(links) == 0 {
		return TrustedCheckpoint{}, ErrCheckpointStoreUnavailable
	}
	current, err := store.Load(ctx, network)
	if err != nil {
		return TrustedCheckpoint{}, fmt.Errorf("load TON checkpoint: %w", err)
	}
	if err := current.Validate(network); err != nil {
		return TrustedCheckpoint{}, err
	}

	expected := cloneBlockID(current.Block)
	for index, link := range links {
		if !sameBlockID(link.Source, expected) || link.Target == nil {
			return TrustedCheckpoint{}, fmt.Errorf("%w at link %d", ErrKeyBlockChainDiscontinuity, index)
		}
		if err := verify(&expected, link.Target, link.SourceBlockProof, link.TargetBlockProof, link.Signatures); err != nil {
			return TrustedCheckpoint{}, fmt.Errorf("verify TON key-block link %d: %w", index, err)
		}
		expected = cloneBlockID(*link.Target)
	}

	next := TrustedCheckpoint{Network: network, Block: expected}
	if err := store.CompareAndSwap(ctx, current, next); err != nil {
		if errors.Is(err, ErrCheckpointConflict) {
			return TrustedCheckpoint{}, ErrCheckpointConflict
		}
		return TrustedCheckpoint{}, fmt.Errorf("persist TON checkpoint: %w", err)
	}
	return next, nil
}

func cloneBlockID(block ton.BlockIDExt) ton.BlockIDExt {
	block.RootHash = append([]byte(nil), block.RootHash...)
	block.FileHash = append([]byte(nil), block.FileHash...)
	return block
}

func sameBlockID(a *ton.BlockIDExt, b ton.BlockIDExt) bool {
	return a != nil &&
		a.Workchain == b.Workchain &&
		a.Shard == b.Shard &&
		a.SeqNo == b.SeqNo &&
		bytes.Equal(a.RootHash, b.RootHash) &&
		bytes.Equal(a.FileHash, b.FileHash)
}
