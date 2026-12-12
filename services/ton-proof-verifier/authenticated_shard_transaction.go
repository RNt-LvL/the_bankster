package verifier

import (
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var (
	ErrInvalidAuthenticatedShardProof = errors.New("invalid authenticated TON shard proof input")
	ErrShardBlockIdentityMismatch = errors.New("TON shard block identity mismatch")
	ErrShardAccountBlocksUnavailable = errors.New("TON shard block has no account-block dictionary")
)

// VerifyTransactionAgainstAuthenticatedMasterchain proves transaction inclusion
// across the shard-to-masterchain boundary. The masterchain block MUST already
// have been authenticated from the operator-pinned checkpoint and validator
// chain. masterchainShardProof is the two-root proof accepted by
// ton.CheckShardInMasterProofForAccount: a masterchain block proof and a proof
// of its state containing shard_hashes. shardBlockProof is a proof rooted at
// shardBlock.RootHash. All cells must be parsed from bounded provider payloads.
//
// This function verifies the exact shard block identity against the authenticated
// masterchain shard commitment, parses ShardAccountBlocks from that proved shard
// block, and checks the exact transaction hash/LT/account. It does not authenticate
// the masterchain trust chain, inspect transaction semantics, handle fork choice,
// or authorize a ledger credit.
func VerifyTransactionAgainstAuthenticatedMasterchain(
	masterchain *ton.BlockIDExt,
	shardBlock *ton.BlockIDExt,
	masterchainShardProof []*cell.Cell,
	shardBlockProof *cell.Cell,
	destination *address.Address,
	transactionHash []byte,
	logicalTime uint64,
) error {
	if masterchain == nil || shardBlock == nil || shardBlockProof == nil ||
		destination == nil || destination.IsAddrNone() || destination.Anycast() != nil ||
		destination.BitsLen() != 256 || len(destination.Data()) != 32 ||
		len(transactionHash) != 32 || logicalTime == 0 ||
		masterchain.Workchain != address.MasterchainID ||
		masterchain.Shard != -9223372036854775808 ||
		masterchain.SeqNo == 0 || len(masterchain.RootHash) != 32 ||
		len(masterchain.FileHash) != 32 ||
		shardBlock.Workchain != destination.Workchain() ||
		shardBlock.Shard == 0 || shardBlock.SeqNo == 0 ||
		len(shardBlock.RootHash) != 32 || len(shardBlock.FileHash) != 32 ||
		len(masterchainShardProof) != 2 || masterchainShardProof[0] == nil ||
		masterchainShardProof[1] == nil {
		return ErrInvalidAuthenticatedShardProof
	}

	if err := ton.CheckShardInMasterProofForAccount(masterchain, masterchainShardProof, shardBlock, destination); err != nil {
		return fmt.Errorf("authenticate shard commitment in masterchain: %w", err)
	}

	block, err := ton.CheckBlockProof(shardBlockProof, shardBlock.RootHash)
	if err != nil {
		return fmt.Errorf("verify shard block root proof: %w", err)
	}
	if block == nil || block.BlockInfo.NotMaster ||
		block.BlockInfo.SeqNo != shardBlock.SeqNo ||
		block.BlockInfo.Shard.WorkchainID != shardBlock.Workchain ||
		uint64(block.BlockInfo.Shard.GetShardID()) != uint64(shardBlock.Shard) {
		return ErrShardBlockIdentityMismatch
	}
	if block.Extra == nil || block.Extra.ShardAccountBlocks == nil {
		return ErrShardAccountBlocksUnavailable
	}

	loader, err := block.Extra.ShardAccountBlocks.BeginParse()
	if err != nil {
		return fmt.Errorf("open shard account-block dictionary proof: %w", err)
	}
	var shardAccounts tlb.ShardAccountBlocks
	if err := tlb.LoadFromCellAsProof(&shardAccounts, loader); err != nil {
		return fmt.Errorf("parse shard account-block dictionary proof: %w", err)
	}
	if shardAccounts.Accounts == nil || shardAccounts.Accounts.AugmentedDictionary == nil {
		return ErrShardAccountBlocksUnavailable
	}
	if err := VerifyTransactionInShardAccountBlocks(transactionHash, logicalTime, destination.Data(), &shardAccounts); err != nil {
		return err
	}
	return nil
}
