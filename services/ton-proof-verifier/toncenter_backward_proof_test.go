package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/toncenter"
)

func TestVerifyToncenterBackwardKeyBlockLinkRejectsMissingProofCells(t *testing.T) {
	from := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 10, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	if err := VerifyToncenterBackwardKeyBlockLink(from, &toncenter.McProofV2{}); !errors.Is(err, ErrInvalidToncenterBackwardProof) {
		t.Fatalf("expected missing proof rejection, got %v", err)
	}
}

func TestVerifyToncenterBackwardKeyBlockLinkRejectsUntrustedSourceIdentity(t *testing.T) {
	from := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 10, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	link := &toncenter.McProofV2{}
	link.From.Workchain = -1
	link.From.Shard = -9223372036854775808
	link.From.Seqno = 11
	link.To.Workchain = -1
	link.To.Shard = -9223372036854775808
	link.To.Seqno = 1
	link.ToKeyBlock = true
	if err := VerifyToncenterBackwardKeyBlockLink(from, link); !errors.Is(err, ErrInvalidToncenterBackwardProof) {
		t.Fatalf("expected source identity mismatch rejection, got %v", err)
	}
}

func TestVerifyToncenterBackwardProofAnchorRequiresExactIdentity(t *testing.T) {
	expected := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 42, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	provider := toncenter.BlockID{Workchain: -1, Shard: -9223372036854775808, Seqno: 42, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	if err := VerifyToncenterBackwardProofAnchor(provider, expected); err != nil {
		t.Fatalf("expected exact anchor to pass, got %v", err)
	}
	provider.Seqno++
	if err := VerifyToncenterBackwardProofAnchor(provider, expected); !errors.Is(err, ErrInvalidToncenterBackwardProof) {
		t.Fatalf("expected sequence mismatch rejection, got %v", err)
	}
}
