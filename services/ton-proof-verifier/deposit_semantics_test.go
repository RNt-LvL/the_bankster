package verifier

import (
	"errors"
	"math/big"
	"testing"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
)

func validIncomingDeposit() (*tlb.Transaction, *address.Address, *big.Int) {
	destination := address.NewAddress(0, 0, bytes32(0x42))
	tx := &tlb.Transaction{
		AccountAddr: bytes32(0x42),
		IO: struct {
			In  *tlb.Message       `tlb:"maybe ^"`
			Out *tlb.MessagesList  `tlb:"maybe ^"`
		}{
			In: &tlb.Message{
				MsgType: tlb.MsgTypeInternal,
				Msg: &tlb.InternalMessage{
					DstAddr: destination.Copy(),
					Amount: tlb.FromNanoTON(big.NewInt(2_000_000_000)),
				},
			},
		},
		Description: &tlb.TransactionDescriptionOrdinary{},
	}
	return tx, destination, big.NewInt(1_000_000_000)
}

func bytes32(value byte) []byte {
	out := make([]byte, 32)
	for i := range out { out[i] = value }
	return out
}

func TestVerifyIncomingTONDepositAcceptsValidOrdinaryInboundTransfer(t *testing.T) {
	tx, destination, minimum := validIncomingDeposit()
	if err := VerifyIncomingTONDeposit(tx, 0, destination, minimum); err != nil {
		t.Fatalf("valid inbound transfer rejected: %v", err)
	}
}

func TestVerifyIncomingTONDepositRejectsInvalidOrNonCreditableTransactions(t *testing.T) {
	tests := []struct {
		name string
		mutate func(*tlb.Transaction, *address.Address)
	}{
		{name: "wrong account hash", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.AccountAddr = bytes32(0x43) }},
		{name: "wrong destination", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.IO.In.AsInternal().DstAddr = address.NewAddress(0, 0, bytes32(0x43)) }},
		{name: "bounced message", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.IO.In.AsInternal().Bounced = true }},
		{name: "insufficient amount", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.IO.In.AsInternal().Amount = tlb.FromNanoTON(big.NewInt(1)) }},
		{name: "aborted transaction", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.Description.(*tlb.TransactionDescriptionOrdinary).Aborted = true }},
		{name: "bounce phase", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.Description.(*tlb.TransactionDescriptionOrdinary).BouncePhase = &tlb.BouncePhase{} }},
		{name: "failed action phase", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.Description.(*tlb.TransactionDescriptionOrdinary).ActionPhase = &tlb.ActionPhase{Success: false} }},
		{name: "non-ordinary transaction", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.Description = &tlb.TransactionDescriptionStorage{} }},
		{name: "missing inbound message", mutate: func(tx *tlb.Transaction, _ *address.Address) { tx.IO.In = nil }},
		{name: "external inbound message", mutate: func(tx *tlb.Transaction, destination *address.Address) {
			tx.IO.In = &tlb.Message{MsgType: tlb.MsgTypeExternalIn, Msg: &tlb.ExternalMessage{DstAddr: destination.Copy()}}
		}},
		{name: "message type and payload mismatch", mutate: func(tx *tlb.Transaction, destination *address.Address) {
			tx.IO.In = &tlb.Message{MsgType: tlb.MsgTypeInternal, Msg: &tlb.ExternalMessage{DstAddr: destination.Copy()}}
		}},
		{name: "missing parsed message payload", mutate: func(tx *tlb.Transaction, _ *address.Address) {
			tx.IO.In = &tlb.Message{MsgType: tlb.MsgTypeInternal}
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			tx, destination, minimum := validIncomingDeposit()
			test.mutate(tx, destination)
			if err := VerifyIncomingTONDeposit(tx, 0, destination, minimum); !errors.Is(err, ErrDepositNotCreditable) {
				t.Fatalf("expected non-creditable rejection, got %v", err)
			}
		})
	}
}

func TestVerifyIncomingTONDepositRejectsMalformedPolicyInputs(t *testing.T) {
	tx, destination, minimum := validIncomingDeposit()
	if err := VerifyIncomingTONDeposit(tx, 0, nil, minimum); !errors.Is(err, ErrInvalidDepositSemantics) {
		t.Fatalf("expected missing destination rejection, got %v", err)
	}
	if err := VerifyIncomingTONDeposit(tx, 0, destination, big.NewInt(0)); !errors.Is(err, ErrInvalidDepositSemantics) {
		t.Fatalf("expected non-positive minimum rejection, got %v", err)
	}
	if err := VerifyIncomingTONDeposit(tx, 1, destination, minimum); !errors.Is(err, ErrDepositNotCreditable) {
		t.Fatalf("expected workchain mismatch rejection, got %v", err)
	}
}
