package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/toncenter"
	"github.com/xssnick/tonutils-go/tvm/cell"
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


func TestValidateToncenterShardBlockProofEnvelopeRejectsEmptyAndOversizedResponses(t *testing.T) {
	expected := &ton.BlockIDExt{Workchain: 0, Shard: -9223372036854775808, SeqNo: 7, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	if err := ValidateToncenterShardBlockProofEnvelope(nil, expected); !errors.Is(err, ErrInvalidToncenterShardProofEnvelope) {
		t.Fatalf("expected nil response rejection, got %v", err)
	}
	response := &toncenter.ShardBlockProofV2{}
	if err := ValidateToncenterShardBlockProofEnvelope(response, expected); !errors.Is(err, ErrInvalidToncenterShardProofEnvelope) {
		t.Fatalf("expected empty response rejection, got %v", err)
	}
	response.Links = make([]toncenter.ShardProofLinkV2, maxToncenterShardProofLinks+1)
	response.McProof = make([]toncenter.McProofV2, 1)
	if err := ValidateToncenterShardBlockProofEnvelope(response, expected); !errors.Is(err, ErrInvalidToncenterShardProofEnvelope) {
		t.Fatalf("expected oversized response rejection, got %v", err)
	}
}

func TestValidateToncenterShardBlockProofEnvelopeRejectsProviderBlockMismatch(t *testing.T) {
	expected := &ton.BlockIDExt{Workchain: 0, Shard: -9223372036854775808, SeqNo: 7, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	response := &toncenter.ShardBlockProofV2{}
	response.From = toncenter.BlockID{Workchain: 0, Shard: -9223372036854775808, Seqno: 8, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	response.MasterID = toncenter.BlockID{Workchain: -1, Shard: -9223372036854775808, Seqno: 10, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	response.Links = []toncenter.ShardProofLinkV2{{ID: toncenter.BlockID{Workchain: 0, Shard: -9223372036854775808, Seqno: 7, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}, Proof: cell.BeginCell().EndCell()}}
	response.McProof = []toncenter.McProofV2{{From: response.MasterID, To: toncenter.BlockID{Workchain: -1, Shard: -9223372036854775808, Seqno: 9, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}, ToKeyBlock: true, Proof: cell.BeginCell().EndCell(), DestProof: cell.BeginCell().EndCell(), StateProof: cell.BeginCell().EndCell()}}
	if err := ValidateToncenterShardBlockProofEnvelope(response, expected); !errors.Is(err, ErrInvalidToncenterShardProofEnvelope) {
		t.Fatalf("expected shard identity mismatch rejection, got %v", err)
	}
}

func TestValidateToncenterShardBlockProofEnvelopeAllowsIntermediateNonKeyBlockLinks(t *testing.T) {
	expected := &ton.BlockIDExt{Workchain: 0, Shard: -9223372036854775808, SeqNo: 7, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	masterFrom := toncenter.BlockID{Workchain: -1, Shard: -9223372036854775808, Seqno: 10, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	masterTo := toncenter.BlockID{Workchain: -1, Shard: -9223372036854775808, Seqno: 9, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
	response := &toncenter.ShardBlockProofV2{
		From: expectedToToncenterBlockID(expected),
		MasterID: masterFrom,
		Links: []toncenter.ShardProofLinkV2{{
			ID: expectedToToncenterBlockID(expected),
			Proof: cell.BeginCell().EndCell(),
		}},
		McProof: []toncenter.McProofV2{{
			From: masterFrom,
			To: masterTo,
			ToKeyBlock: false,
			Proof: cell.BeginCell().EndCell(),
			DestProof: cell.BeginCell().EndCell(),
			StateProof: cell.BeginCell().EndCell(),
		}},
	}
	if err := ValidateToncenterShardBlockProofEnvelope(response, expected); err != nil {
		t.Fatalf("expected structurally valid intermediate non-key link to pass, got %v", err)
	}
}

func expectedToToncenterBlockID(id *ton.BlockIDExt) toncenter.BlockID {
	return toncenter.BlockID{
		Workchain: id.Workchain,
		Shard: id.Shard,
		Seqno: uint64(id.SeqNo),
		RootHash: append([]byte(nil), id.RootHash...),
		FileHash: append([]byte(nil), id.FileHash...),
	}
}

func TestBackwardBlockLinkSupportsNonKeyDestinationWithoutWeakeningKeyBlockGuard(t *testing.T) {
	trusted := &ton.BlockIDExt{
		Workchain: -1, Shard: -9223372036854775808, SeqNo: 10,
		RootHash: make([]byte, 32), FileHash: make([]byte, 32),
	}
	link := &toncenter.McProofV2{
		From: toncenter.BlockID{
			Workchain: -1, Shard: -9223372036854775808, Seqno: 10,
			RootHash: make([]byte, 32), FileHash: make([]byte, 32),
		},
		To: toncenter.BlockID{
			Workchain: -1, Shard: -9223372036854775808, Seqno: 9,
			RootHash: make([]byte, 32), FileHash: make([]byte, 32),
		},
		ToKeyBlock: false,
		Proof: cell.BeginCell().EndCell(),
		DestProof: cell.BeginCell().EndCell(),
		StateProof: cell.BeginCell().EndCell(),
	}
	if err := VerifyToncenterBackwardKeyBlockLink(trusted, link); err != ErrInvalidToncenterBackwardProof {
		t.Fatalf("key-block-only verifier must reject non-key destination before proof evaluation, got %v", err)
	}
	if err := VerifyToncenterBackwardBlockLink(trusted, link); err == nil {
		t.Fatal("general backward verifier must still cryptographically evaluate the proof")
	} else if err == ErrInvalidToncenterBackwardProof {
		t.Fatal("general verifier must reach the cryptographic verifier for a structurally valid non-key link")
	}
}

func TestMixedBackwardProofWalkerRejectsUnanchoredFirstLink(t *testing.T) {
	trusted := &ton.BlockIDExt{
		Workchain: -1, Shard: -9223372036854775808, SeqNo: 10,
		RootHash: make([]byte, 32), FileHash: make([]byte, 32),
	}
	expected := &ton.BlockIDExt{
		Workchain: -1, Shard: -9223372036854775808, SeqNo: 9,
		RootHash: make([]byte, 32), FileHash: make([]byte, 32),
	}
	link := toncenter.McProofV2{
		From: toncenter.BlockID{
			Workchain: -1, Shard: -9223372036854775808, Seqno: 11,
			RootHash: make([]byte, 32), FileHash: make([]byte, 32),
		},
		To: toncenter.BlockID{
			Workchain: -1, Shard: -9223372036854775808, Seqno: 9,
			RootHash: make([]byte, 32), FileHash: make([]byte, 32),
		},
		ToKeyBlock: false,
		Proof: cell.BeginCell().EndCell(),
		DestProof: cell.BeginCell().EndCell(),
		StateProof: cell.BeginCell().EndCell(),
	}
	if err := VerifyToncenterBackwardProofFromAuthenticatedBlock(trusted, []toncenter.McProofV2{link}, expected); !errors.Is(err, ErrInvalidToncenterBackwardProof) {
		t.Fatalf("expected unanchored first link to be rejected, got %v", err)
	}
}
