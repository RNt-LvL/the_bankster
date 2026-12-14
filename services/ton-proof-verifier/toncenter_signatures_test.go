package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/toncenter"
)

func TestBuildToncenterMasterchainSignatureSetRejectsMissingResponse(t *testing.T) {
	target := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 1, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	if _, err := BuildToncenterMasterchainSignatureSet(target, nil, nil); !errors.Is(err, ErrInvalidToncenterSignatureResponse) {
		t.Fatalf("expected missing response rejection, got %v", err)
	}
}

func TestBuildToncenterMasterchainSignatureSetRejectsMismatchedProviderBlock(t *testing.T) {
	target := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 1, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	response := &toncenter.MasterchainBlockSignaturesV2Result{}
	response.ID.Workchain = -1
	response.ID.Shard = -9223372036854775808
	response.ID.Seqno = 2
	response.ID.RootHash = make([]byte, 32)
	response.ID.FileHash = make([]byte, 32)
	response.Signatures = append(response.Signatures, struct {
		NodeID []byte `json:"node_id"`
		Signature []byte `json:"signature"`
		Validator []byte `json:"validator"`
	}{NodeID: make([]byte, 32), Signature: make([]byte, 64), Validator: make([]byte, 32)})
	if _, err := BuildToncenterMasterchainSignatureSet(target, nil, response); !errors.Is(err, ErrInvalidToncenterSignatureResponse) {
		t.Fatalf("expected mismatched block rejection, got %v", err)
	}
}
