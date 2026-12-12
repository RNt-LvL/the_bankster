package verifier

import (
	"errors"
	"testing"
	"math/big"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
)

func TestVerifyAndValidateIncomingTONDepositRejectsTransactionIdentityMismatch(t *testing.T) {
	destination := address.NewAddress(0, 0, make([]byte, 32))
	tx := &tlb.Transaction{AccountAddr: make([]byte, 32), LT: 10}
	err := VerifyAndValidateIncomingTONDeposit(nil, nil, nil, nil, tx, destination, big.NewInt(1), 11)
	if !errors.Is(err, ErrDepositTransactionMismatch) {
		t.Fatalf("expected logical-time mismatch rejection, got %v", err)
	}
}

func TestVerifyAndValidateIncomingTONDepositRejectsAccountMismatchBeforeProofWork(t *testing.T) {
	destination := address.NewAddress(0, 0, make([]byte, 32))
	account := make([]byte, 32)
	account[0] = 1
	tx := &tlb.Transaction{AccountAddr: account, LT: 10}
	err := VerifyAndValidateIncomingTONDeposit(nil, nil, nil, nil, tx, destination, big.NewInt(1), 10)
	if !errors.Is(err, ErrDepositTransactionMismatch) {
		t.Fatalf("expected account mismatch rejection, got %v", err)
	}
}
