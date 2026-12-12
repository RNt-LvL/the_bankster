package verifier

import (
	"bytes"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/toncenter"
)

var ErrInvalidToncenterBackwardProof = errors.New("invalid TON Center backward masterchain proof")

// VerifyToncenterBackwardBlockLink verifies one TON Center v2 mc_proof link
// against an independently authenticated source block. The toKey flag is
// authenticated as part of the proof by tonutils-go; callers must not infer
// trust in the destination merely because the proof is structurally valid.
func VerifyToncenterBackwardBlockLink(
	trustedFrom *ton.BlockIDExt,
	link *toncenter.McProofV2,
) error {
	if trustedFrom == nil || link == nil || link.Proof == nil ||
		link.StateProof == nil || link.DestProof == nil {
		return ErrInvalidToncenterBackwardProof
	}
	if trustedFrom.Workchain != -1 || trustedFrom.Shard != -9223372036854775808 ||
		trustedFrom.SeqNo == 0 || len(trustedFrom.RootHash) != 32 ||
		len(trustedFrom.FileHash) != 32 {
		return ErrInvalidToncenterBackwardProof
	}

	from := link.From
	to := link.To
	if from.Workchain != trustedFrom.Workchain ||
		from.Shard != trustedFrom.Shard ||
		from.Seqno != uint64(trustedFrom.SeqNo) ||
		!bytes.Equal(from.RootHash, trustedFrom.RootHash) ||
		!bytes.Equal(from.FileHash, trustedFrom.FileHash) ||
		to.Workchain != -1 || to.Shard != -9223372036854775808 ||
		to.Seqno == 0 || to.Seqno >= from.Seqno ||
		len(to.RootHash) != 32 || len(to.FileHash) != 32 {
		return ErrInvalidToncenterBackwardProof
	}

	fromID := trustedFrom.Copy()
	toID := &ton.BlockIDExt{
		Workchain: to.Workchain,
		Shard:     to.Shard,
		SeqNo:     uint32(to.Seqno),
		RootHash:  append([]byte(nil), to.RootHash...),
		FileHash:  append([]byte(nil), to.FileHash...),
	}
	if uint64(toID.SeqNo) != to.Seqno {
		return ErrInvalidToncenterBackwardProof
	}

	if err := ton.CheckBackwardBlockProof(
		fromID, toID, link.ToKeyBlock,
		link.StateProof, link.DestProof, link.Proof,
	); err != nil {
		return fmt.Errorf("%w: %v", ErrInvalidToncenterBackwardProof, err)
	}
	return nil
}

// VerifyToncenterBackwardKeyBlockLink is the stricter key-block-only wrapper.
// It refuses non-key destinations before cryptographic verification.
func VerifyToncenterBackwardKeyBlockLink(
	trustedFrom *ton.BlockIDExt,
	link *toncenter.McProofV2,
) error {
	if link == nil || !link.ToKeyBlock {
		return ErrInvalidToncenterBackwardProof
	}
	return VerifyToncenterBackwardBlockLink(trustedFrom, link)
}

// VerifyToncenterBackwardProofFromAuthenticatedBlock walks a mixed-key-status
// mc_proof chain from an independently authenticated masterchain block. The
// starting block must be authenticated outside this provider response (for
// example, by a separately verified forward proof). This function verifies
// continuity and every link but does not advance the persisted key-block
// checkpoint when a link ends at a non-key block.
func VerifyToncenterBackwardProofFromAuthenticatedBlock(
	trustedStart *ton.BlockIDExt,
	links []toncenter.McProofV2,
	expectedOlderBlock *ton.BlockIDExt,
) error {
	if trustedStart == nil || expectedOlderBlock == nil || len(links) == 0 {
		return ErrInvalidToncenterBackwardProof
	}
	current := trustedStart.Copy()
	for i := range links {
		if err := VerifyToncenterBackwardBlockLink(current, &links[i]); err != nil {
			return fmt.Errorf("%w: link %d: %v", ErrInvalidToncenterBackwardProof, i, err)
		}
		to := links[i].To
		current = &ton.BlockIDExt{
			Workchain: to.Workchain,
			Shard:     to.Shard,
			SeqNo:     uint32(to.Seqno),
			RootHash:  append([]byte(nil), to.RootHash...),
			FileHash:  append([]byte(nil), to.FileHash...),
		}
		if uint64(current.SeqNo) != to.Seqno {
			return ErrInvalidToncenterBackwardProof
		}
	}
	if !current.Equals(expectedOlderBlock) {
		return fmt.Errorf("%w: proof chain does not terminate at requested older block", ErrInvalidToncenterBackwardProof)
	}
	return nil
}

// VerifyToncenterBackwardProofFromCheckpoint walks backward from an independently
// authenticated checkpoint through key-block destinations only. Every link must
// begin at the exact previously verified block and terminate at expectedOlderBlock.
// Never start this walk from the provider's untrusted mc_id.
func VerifyToncenterBackwardProofFromCheckpoint(
	trustedCheckpoint *ton.BlockIDExt,
	links []toncenter.McProofV2,
	expectedOlderBlock *ton.BlockIDExt,
) error {
	if trustedCheckpoint == nil || expectedOlderBlock == nil || len(links) == 0 {
		return ErrInvalidToncenterBackwardProof
	}
	current := trustedCheckpoint.Copy()
	for i := range links {
		if err := VerifyToncenterBackwardKeyBlockLink(current, &links[i]); err != nil {
			return fmt.Errorf("%w: link %d: %v", ErrInvalidToncenterBackwardProof, i, err)
		}
		to := links[i].To
		current = &ton.BlockIDExt{
			Workchain: to.Workchain,
			Shard:     to.Shard,
			SeqNo:     uint32(to.Seqno),
			RootHash:  append([]byte(nil), to.RootHash...),
			FileHash:  append([]byte(nil), to.FileHash...),
		}
		if uint64(current.SeqNo) != to.Seqno {
			return ErrInvalidToncenterBackwardProof
		}
	}
	if !current.Equals(expectedOlderBlock) {
		return fmt.Errorf("%w: proof chain does not terminate at requested older block", ErrInvalidToncenterBackwardProof)
	}
	return nil
}

// VerifyToncenterBackwardProofAnchor is a convenience guard for the API
// response's masterchain ID. It checks identity only; callers must separately
// authenticate that ID or prove a continuous backward chain to a trusted block.
func VerifyToncenterBackwardProofAnchor(
	providerMasterID toncenter.BlockID,
	expected *ton.BlockIDExt,
) error {
	if expected == nil || providerMasterID.Workchain != expected.Workchain ||
		providerMasterID.Shard != expected.Shard ||
		providerMasterID.Seqno != uint64(expected.SeqNo) ||
		!bytes.Equal(providerMasterID.RootHash, expected.RootHash) ||
		!bytes.Equal(providerMasterID.FileHash, expected.FileHash) {
		return ErrInvalidToncenterBackwardProof
	}
	return nil
}

// ErrInvalidToncenterShardProofEnvelope marks malformed or oversized provider
// responses. Passing this structural check is not cryptographic authentication.
var ErrInvalidToncenterShardProofEnvelope = errors.New("invalid TON Center shard proof envelope")

const maxToncenterShardProofLinks = 64
const maxToncenterMasterchainProofLinks = 64

func validToncenterBlockID(id toncenter.BlockID, masterchain bool) bool {
	if len(id.RootHash) != 32 || len(id.FileHash) != 32 || id.Seqno == 0 {
		return false
	}
	if masterchain {
		return id.Workchain == -1 && id.Shard == -9223372036854775808
	}
	return id.Workchain != -1 && id.Shard != 0
}

// ValidateToncenterShardBlockProofEnvelope applies strict shape and size
// limits to a parsed TON Center v2 getShardBlockProof response before callers
// hand its cells to cryptographic verifiers. It does not trust mc_id, authenticate
// any root, or establish that a shard block is committed by a trusted masterchain.
//
// TON Center may include intermediate backward links whose destination is not
// a key block. These links are structurally valid response members. Verify them
// with VerifyToncenterBackwardBlockLink; use the key-block-only wrapper when
// advancing the independently trusted key-block checkpoint.
func ValidateToncenterShardBlockProofEnvelope(
	response *toncenter.ShardBlockProofV2,
	expectedShardBlock *ton.BlockIDExt,
) error {
	if response == nil || expectedShardBlock == nil ||
		len(response.Links) == 0 || len(response.Links) > maxToncenterShardProofLinks ||
		len(response.McProof) == 0 || len(response.McProof) > maxToncenterMasterchainProofLinks {
		return ErrInvalidToncenterShardProofEnvelope
	}
	if expectedShardBlock.SeqNo == 0 || len(expectedShardBlock.RootHash) != 32 ||
		len(expectedShardBlock.FileHash) != 32 ||
		expectedShardBlock.Workchain == -1 || expectedShardBlock.Shard == 0 {
		return ErrInvalidToncenterShardProofEnvelope
	}
	from := response.From
	if !validToncenterBlockID(from, false) ||
		from.Workchain != expectedShardBlock.Workchain ||
		from.Shard != expectedShardBlock.Shard ||
		from.Seqno != uint64(expectedShardBlock.SeqNo) ||
		!bytes.Equal(from.RootHash, expectedShardBlock.RootHash) ||
		!bytes.Equal(from.FileHash, expectedShardBlock.FileHash) ||
		!validToncenterBlockID(response.MasterID, true) {
		return ErrInvalidToncenterShardProofEnvelope
	}
	for i := range response.Links {
		link := response.Links[i]
		if link.Proof == nil || !validToncenterBlockID(link.ID, false) {
			return ErrInvalidToncenterShardProofEnvelope
		}
	}
	for i := range response.McProof {
		link := response.McProof[i]
		if link.Proof == nil || link.DestProof == nil || link.StateProof == nil ||
			!validToncenterBlockID(link.From, true) ||
			!validToncenterBlockID(link.To, true) ||
			link.To.Seqno >= link.From.Seqno {
			return ErrInvalidToncenterShardProofEnvelope
		}
	}
	return nil
}
