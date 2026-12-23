package verifier

import (
	"bytes"
	"errors"
	"math/big"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
)

var (
	ErrInvalidDepositSemantics = errors.New("invalid TON deposit transaction semantics")
	ErrDepositNotCreditable = errors.New("TON transaction is not a creditable inbound deposit")
)

// VerifyIncomingTONDeposit validates the business semantics of an already
// cryptographically authenticated transaction. The caller must first verify
// masterchain/key-block continuity, shard inclusion in the masterchain, and
// exact transaction inclusion in the authenticated shard account-block
// dictionary. This function is not a proof verifier and cannot authorize a
// ledger write on its own.
func VerifyIncomingTONDeposit(tx *tlb.Transaction, accountWorkchain int32, expectedDestination *address.Address, minimumAmountNano *big.Int) error {
	if tx == nil || expectedDestination == nil || expectedDestination.IsAddrNone() ||
		expectedDestination.BitsLen() != 256 || expectedDestination.Anycast() != nil ||
		len(expectedDestination.Data()) != 32 || minimumAmountNano == nil ||
		minimumAmountNano.Sign() <= 0 || len(tx.AccountAddr) != 32 {
		return ErrInvalidDepositSemantics
	}

	if expectedDestination.Workchain() != accountWorkchain ||
		!bytes.Equal(tx.AccountAddr, expectedDestination.Data()) {
		return ErrDepositNotCreditable
	}
	if tx.IO.In == nil || tx.IO.In.MsgType != tlb.MsgTypeInternal {
		return ErrDepositNotCreditable
	}
	// Do not use Message.AsInternal here: it is an unchecked type assertion
	// and would panic if a malformed or external inbound message reaches this
	// semantic boundary.
	inbound, ok := tx.IO.In.Msg.(*tlb.InternalMessage)
	if !ok || inbound == nil || inbound.DstAddr == nil || inbound.Bounced ||
		!inbound.DstAddr.Equals(expectedDestination) ||
		inbound.Amount.Nano().Cmp(minimumAmountNano) < 0 {
		return ErrDepositNotCreditable
	}

	switch description := tx.Description.(type) {
	case *tlb.TransactionDescriptionOrdinary:
		if description == nil || description.Aborted || description.BouncePhase != nil ||
			(description.ActionPhase != nil && !description.ActionPhase.Success) {
			return ErrDepositNotCreditable
		}
	case tlb.TransactionDescriptionOrdinary:
		if description.Aborted || description.BouncePhase != nil ||
			(description.ActionPhase != nil && !description.ActionPhase.Success) {
			return ErrDepositNotCreditable
		}
	default:
		// Deposit processing is restricted to ordinary transactions. Storage,
		// tick-tock, split/merge and unknown descriptions fail closed.
		return ErrDepositNotCreditable
	}
	return nil
}
