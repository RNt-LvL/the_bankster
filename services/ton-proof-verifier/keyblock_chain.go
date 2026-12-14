package verifier

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var (
	ErrInvalidTrustedCheckpoint = errors.New("invalid trusted TON checkpoint")
	ErrUntrustedNetwork = errors.New("TON checkpoint network mismatch")
	ErrInvalidKeyBlockLink = errors.New("invalid TON key-block link")
)

// TrustedCheckpoint is an operator-pinned trust anchor. It must be provisioned
// out of band from the official network configuration's validator.init_block or a later independently authenticated key block.
// It must never be populated from the same HTTP provider that supplies proofs.
type TrustedCheckpoint struct {
	Network string
	Block ton.BlockIDExt
}

// Validate checks only the shape and network binding of an operator-supplied
// checkpoint. It cannot establish that the hashes are canonical; that is the
// operator's explicit trust decision.
func (c TrustedCheckpoint) Validate(expectedNetwork string) error {
	if c.Network == "" || expectedNetwork == "" || c.Network != expectedNetwork {
		return ErrUntrustedNetwork
	}
	if c.Block.Workchain != -1 || c.Block.Shard != -9223372036854775808 ||
		c.Block.SeqNo == 0 || len(c.Block.RootHash) != 32 || len(c.Block.FileHash) != 32 {
		return ErrInvalidTrustedCheckpoint
	}
	return nil
}

// VerifyForwardKeyBlockFromCheckpoint binds the source proof to the exact
// operator-pinned checkpoint before validating the forward key-block link.
func VerifyForwardKeyBlockFromCheckpoint(
	checkpoint TrustedCheckpoint,
	expectedNetwork string,
	target *ton.BlockIDExt,
	sourceBlockProof *cell.Cell,
	targetBlockProof *cell.Cell,
	signatures any,
) error {
	if err := checkpoint.Validate(expectedNetwork); err != nil {
		return err
	}
	if target == nil {
		return ErrInvalidKeyBlockLink
	}
	source := checkpoint.Block.Copy()
	return VerifyForwardKeyBlockLink(source, target, sourceBlockProof, targetBlockProof, signatures)
}

// VerifyForwardKeyBlockLink verifies one forward transition from an already
// trusted masterchain key block to a later key block. The source proof must
// expose ConfigParam 28 and 34; the destination proof must include a key block.
// tonutils-go verifies the destination block signature quorum using the source
// validator set and Catchain rules. Callers must persist each accepted key
// block as the next checkpoint and must not skip failed/intermediate links.
//
// This is not a zero-state bootstrap and does not persist or authenticate the
// initial checkpoint. The caller must pass only an operator-pinned source.
func VerifyForwardKeyBlockLink(
	source *ton.BlockIDExt,
	target *ton.BlockIDExt,
	sourceBlockProof *cell.Cell,
	targetBlockProof *cell.Cell,
	signatures any,
) error {
	if source == nil || target == nil || sourceBlockProof == nil ||
		targetBlockProof == nil || signatures == nil {
		return ErrInvalidKeyBlockLink
	}
	if source.Workchain != -1 || source.Shard != -9223372036854775808 ||
		target.Workchain != -1 || target.Shard != -9223372036854775808 ||
		len(source.RootHash) != 32 || len(source.FileHash) != 32 ||
		len(target.RootHash) != 32 || len(target.FileHash) != 32 ||
		target.SeqNo <= source.SeqNo {
		return ErrInvalidKeyBlockLink
	}
	sourceBlock, err := ton.CheckBlockProof(sourceBlockProof, source.RootHash)
	if err != nil || !matchesMasterchainBlockIdentity(sourceBlock, source) || !sourceBlock.BlockInfo.KeyBlock {
		return fmt.Errorf("%w: source proof does not match the pinned masterchain key block", ErrInvalidKeyBlockLink)
	}
	targetBlock, err := ton.CheckBlockProof(targetBlockProof, target.RootHash)
	if err != nil || !matchesMasterchainBlockIdentity(targetBlock, target) || !targetBlock.BlockInfo.KeyBlock {
		return fmt.Errorf("%w: target proof does not match the requested masterchain key block", ErrInvalidKeyBlockLink)
	}
	if err := ton.CheckForwardBlockProof(source, target, true, sourceBlockProof, targetBlockProof, signatures); err != nil {
		return fmt.Errorf("%w: %v", ErrInvalidKeyBlockLink, err)
	}
	return nil
}


// matchesMasterchainBlockIdentity binds the parsed block header to the complete
// masterchain BlockIDExt supplied by the caller. Root-hash verification alone
// does not check the seqno/workchain/shard fields carried alongside the root.
func matchesMasterchainBlockIdentity(block *tlb.Block, id *ton.BlockIDExt) bool {
	return block != nil && id != nil &&
		!block.BlockInfo.NotMaster &&
		block.BlockInfo.SeqNo == id.SeqNo &&
		block.BlockInfo.Shard.WorkchainID == id.Workchain &&
		uint64(block.BlockInfo.Shard.GetShardID()) == uint64(id.Shard)
}
