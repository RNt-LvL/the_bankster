package verifier

import (
	"bytes"
	"errors"
	"fmt"
	"math/big"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var ErrDepositTransactionMismatch = errors.New("TON deposit transaction does not match the supplied inclusion identity")

// VerifyAndValidateIncomingTONDeposit binds the parsed transaction to its
// canonical cell hash, verifies its inclusion across the authenticated
// masterchain/shard boundary, and only then checks inbound deposit semantics.
// masterchain must already be authenticated from the persisted operator trust
// checkpoint. This function returns no ledger authorization token and never
// writes a proof record or customer balance.
func VerifyAndValidateIncomingTONDeposit(
	masterchain *ton.BlockIDExt,
	shardBlock *ton.BlockIDExt,
	masterchainShardProof []*cell.Cell,
	shardBlockProof *cell.Cell,
	tx *tlb.Transaction,
	destination *address.Address,
	minimumAmountNano *big.Int,
	logicalTime uint64,
) error {
	if tx == nil || destination == nil || logicalTime == 0 ||
		tx.LT != logicalTime || len(tx.AccountAddr) != 32 ||
		!bytes.Equal(tx.AccountAddr, destination.Data()) {
		return ErrDepositTransactionMismatch
	}

	txCell, err := tlb.ToCell(tx)
	if err != nil {
		return fmt.Errorf("serialize canonical TON transaction for hash binding: %w", err)
	}
	transactionHash := txCell.Hash()
	if len(transactionHash) != 32 {
		return ErrDepositTransactionMismatch
	}

	if err := VerifyTransactionAgainstAuthenticatedMasterchain(
		masterchain,
		shardBlock,
		masterchainShardProof,
		shardBlockProof,
		destination,
		transactionHash,
		logicalTime,
	); err != nil {
		return err
	}
	if err := VerifyIncomingTONDeposit(tx, destination.Workchain(), destination, minimumAmountNano); err != nil {
		return err
	}
	return nil
}
