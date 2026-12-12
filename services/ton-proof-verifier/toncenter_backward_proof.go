package verifier

import (
	"bytes"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/toncenter"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var ErrInvalidToncenterBackwardProof = errors.New("invalid TON Center backward masterchain proof")

// VerifyToncenterBackwardKeyBlockLink verifies one TON Center v2 mc_proof
// link using tonutils-go's backward-proof verifier. The from block MUST already
// be an independently authenticated masterchain checkpoint. This function
// never authenticates a provider-supplied from block on its own.
func VerifyToncenterBackwardKeyBlockLink(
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
		len(to.RootHash) != 32 || len(to.FileHash) != 32 ||
		!link.ToKeyBlock {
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

// VerifyToncenterBackwardProofToCheckpoint walks a provider-supplied backward
// proof chain only while every link begins at the exact previously verified
// block. The final destination must equal the caller's independently trusted
// checkpoint. No provider-supplied block is promoted to trust by this helper.
func VerifyToncenterBackwardProofToCheckpoint(
	start *ton.BlockIDExt,
	links []toncenter.McProofV2,
	trustedCheckpoint *ton.BlockIDExt,
) error {
	if start == nil || trustedCheckpoint == nil || len(links) == 0 {
		return ErrInvalidToncenterBackwardProof
	}
	current := start.Copy()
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
	if !current.Equals(trustedCheckpoint) {
		return fmt.Errorf("%w: proof chain does not terminate at trusted checkpoint", ErrInvalidToncenterBackwardProof)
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

// Keep the cell import explicit in this adapter's public contract tests.
var _ *cell.Cell
