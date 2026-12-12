package verifier

import (
	"errors"
	"testing"

	"github.com/xssnick/tonutils-go/tlb"
)

func TestVerifyTransactionInShardAccountBlocksRejectsMalformedInputs(t *testing.T) {
	empty, err := tlb.NewShardAccountBlocksAugDict()
	if err != nil { t.Fatalf("create empty dictionary: %v", err) }
	blocks := &tlb.ShardAccountBlocks{Accounts: empty}
	validHash := make([]byte, 32)

	tests := []struct {
		name string
		hash []byte
		lt uint64
		account []byte
		blocks *tlb.ShardAccountBlocks
	}{
		{name:"short transaction hash", hash:validHash[:31], lt:1, account:validHash, blocks:blocks},
		{name:"zero logical time", hash:validHash, lt:0, account:validHash, blocks:blocks},
		{name:"short account hash", hash:validHash, lt:1, account:validHash[:31], blocks:blocks},
		{name:"nil dictionary", hash:validHash, lt:1, account:validHash, blocks:nil},
		{name:"nil account dictionary", hash:validHash, lt:1, account:validHash, blocks:&tlb.ShardAccountBlocks{}},
		{name:"nil augmented dictionary backing", hash:validHash, lt:1, account:validHash, blocks:&tlb.ShardAccountBlocks{Accounts:&tlb.ShardAccountBlocksAugDict{}}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := VerifyTransactionInShardAccountBlocks(test.hash, test.lt, test.account, test.blocks)
			if !errors.Is(err, ErrInvalidTransactionProofInput) {
				t.Fatalf("expected invalid input error, got %v", err)
			}
		})
	}
}

func TestVerifyTransactionInShardAccountBlocksRejectsMissingTransaction(t *testing.T) {
	empty, err := tlb.NewShardAccountBlocksAugDict()
	if err != nil { t.Fatalf("create empty dictionary: %v", err) }
	blocks := &tlb.ShardAccountBlocks{Accounts: empty}
	hash, account := make([]byte, 32), make([]byte, 32)
	err = VerifyTransactionInShardAccountBlocks(hash, 1, account, blocks)
	if !errors.Is(err, ErrTransactionNotIncluded) {
		t.Fatalf("expected transaction-not-included error, got %v", err)
	}
}
