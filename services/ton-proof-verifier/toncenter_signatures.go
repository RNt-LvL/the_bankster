package verifier

import (
	"bytes"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/toncenter"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var ErrInvalidToncenterSignatureResponse = errors.New("invalid TON Center masterchain signature response")

// BuildToncenterMasterchainSignatureSet validates a TON Center v2 signature
// response against the requested masterchain block and derives the signature
// set metadata from the locally parsed, root-authenticated key-block header.
// Provider-supplied validator keys are checked against node_id_short; the
// resulting set is still cryptographically verified by ton.CheckForwardBlockProof
// against the validator set proven under the source key block.
func BuildToncenterMasterchainSignatureSet(
	target *ton.BlockIDExt,
	targetBlockProof *cell.Cell,
	response *toncenter.MasterchainBlockSignaturesV2Result,
) (ton.SignatureSet, error) {
	if target == nil || targetBlockProof == nil || response == nil ||
		target.Workchain != -1 || target.Shard != -9223372036854775808 ||
		target.SeqNo == 0 || len(target.RootHash) != 32 || len(target.FileHash) != 32 ||
		response.ID.Workchain != target.Workchain ||
		response.ID.Shard != target.Shard ||
		response.ID.Seqno != uint64(target.SeqNo) ||
		!bytes.Equal(response.ID.RootHash, target.RootHash) ||
		!bytes.Equal(response.ID.FileHash, target.FileHash) ||
		len(response.Signatures) == 0 {
		return ton.SignatureSet{}, ErrInvalidToncenterSignatureResponse
	}

	block, err := ton.CheckBlockProof(targetBlockProof, target.RootHash)
	if err != nil || !matchesMasterchainBlockIdentity(block, target) || !block.BlockInfo.KeyBlock {
		return ton.SignatureSet{}, fmt.Errorf("%w: target key-block proof identity mismatch", ErrInvalidToncenterSignatureResponse)
	}

	signatures := make([]ton.Signature, 0, len(response.Signatures))
	seen := make(map[string]struct{}, len(response.Signatures))
	for _, item := range response.Signatures {
		if len(item.NodeID) != 32 || len(item.Signature) != 64 || len(item.Validator) != 32 {
			return ton.SignatureSet{}, ErrInvalidToncenterSignatureResponse
		}
		derived, err := TONValidatorNodeID(item.Validator)
		if err != nil || !bytes.Equal(derived[:], item.NodeID) {
			return ton.SignatureSet{}, ErrInvalidToncenterSignatureResponse
		}
		key := string(item.NodeID)
		if _, exists := seen[key]; exists {
			return ton.SignatureSet{}, ErrInvalidToncenterSignatureResponse
		}
		seen[key] = struct{}{}
		signatures = append(signatures, ton.Signature{
			NodeIDShort: append([]byte(nil), item.NodeID...),
			Signature: append([]byte(nil), item.Signature...),
		})
	}

	return ton.SignatureSet{
		ValidatorSetHash: int32(block.BlockInfo.GenValidatorListHashShort),
		CatchainSeqno: int32(block.BlockInfo.GenCatchainSeqno),
		Signatures: signatures,
	}, nil
}

// VerifyForwardKeyBlockLinkWithToncenterSignatures adapts TON Center v2
// signature transport data into the pinned tonutils-go verifier. No provider
// response is trusted without the subsequent source-config and signature checks.
func VerifyForwardKeyBlockLinkWithToncenterSignatures(
	source *ton.BlockIDExt,
	target *ton.BlockIDExt,
	sourceBlockProof *cell.Cell,
	targetBlockProof *cell.Cell,
	response *toncenter.MasterchainBlockSignaturesV2Result,
) error {
	signatures, err := BuildToncenterMasterchainSignatureSet(target, targetBlockProof, response)
	if err != nil {
		return err
	}
	return VerifyForwardKeyBlockLink(source, target, sourceBlockProof, targetBlockProof, signatures)
}
