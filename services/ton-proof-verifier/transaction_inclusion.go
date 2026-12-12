package verifier

import (
	"bytes"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var (
	ErrInvalidTransactionProofInput = errors.New("invalid TON transaction proof input")
	ErrTransactionNotIncluded = errors.New("TON transaction is not included in the supplied shard block proof")
)

// VerifyTransactionInShardAccountBlocks verifies that the exact transaction
// hash, logical time, and account are present in an already authenticated
// shard block's ShardAccountBlocks dictionary.
//
// The caller MUST authenticate the shard block against a trusted masterchain
// commitment first (including the shard-to-masterchain proof), and MUST parse
// shardAccountBlocks from that authenticated block root. This function does
// not fetch data, authenticate a block, establish finality, inspect inbound
// message semantics, or authorize a deposit credit.
func VerifyTransactionInShardAccountBlocks(
	transactionHash []byte,
	logicalTime uint64,
	accountAddressHash []byte,
	shardAccountBlocks *tlb.ShardAccountBlocks,
) error {
	if len(transactionHash) != 32 || logicalTime == 0 ||
		len(accountAddressHash) != 32 || shardAccountBlocks == nil ||
		shardAccountBlocks.Accounts == nil || shardAccountBlocks.Accounts.AugmentedDictionary == nil {
		return ErrInvalidTransactionProofInput
	}
	var accountValue, accountExtra cell.Slice
	if err := shardAccountBlocks.Accounts.LoadValueExtraByBytesKeyInto(accountAddressHash, &accountValue, &accountExtra); err != nil {
		return fmt.Errorf("%w: account block is absent from shard dictionary: %v", ErrTransactionNotIncluded, err)
	}
	if err := tlb.LoadFromCellAsProof(new(tlb.CurrencyCollection), &accountExtra); err != nil {
		return fmt.Errorf("%w: invalid account augmentation proof: %v", ErrTransactionNotIncluded, err)
	}
	var accountBlock tlb.AccountBlock
	if err := tlb.LoadFromCellAsProof(&accountBlock, &accountValue); err != nil {
		return fmt.Errorf("%w: invalid account block proof: %v", ErrTransactionNotIncluded, err)
	}
	if !bytes.Equal(accountBlock.Addr, accountAddressHash) {
		return fmt.Errorf("%w: embedded account address does not match dictionary key", ErrTransactionNotIncluded)
	}
	if err := ton.CheckTransactionProof(
		transactionHash,
		logicalTime,
		accountAddressHash,
		shardAccountBlocks,
	); err != nil {
		return fmt.Errorf("%w: %v", ErrTransactionNotIncluded, err)
	}
	return nil
}
