package verifier

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/hex"
	"math"
	"math/big"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/liteclient"
	"github.com/xssnick/tonutils-go/ton"
)

// This live test deliberately uses the init_block copied from the raw
// testnet-global.config.json at the PGP-verified TON repository commit
// 2e2565db2b57756ac56a0e0dd058e1fc4b6a1204. It does not read or write the
// Bankster checkpoint database and does not authorize deposit crediting.
// The default destination is the public testnet explorer example published
// in the official TON docs deep-links guide. The test discovers an actual
// inbound transaction from the current proof-checked account history.
const (
	liveTestnetExampleDestination = "Ef8zMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM0vF"
	liveTestnetInitSeqno = uint32(58834988)
	liveTestnetInitRoot  = "jHEWFMBqUT4CbdFFby8Bo7W0EvWpn/GwUOI+mxAyMdk="
	liveTestnetInitFile  = "iYwlpFmaM76gtELoDsOHdGHqrIJLSX67vGcPfQd5Jdc="
	liveTestnetConfigURL = "https://ton.org/testnet-global.config.json"
)

func newLiveTestnetProofClient(t *testing.T) (*ProofCheckedLiteClient, context.Context) {
	t.Helper()
	if os.Getenv("BANKSTER_TON_TESTNET_LIVE_PROOF") != "1" {
		t.Skip("set BANKSTER_TON_TESTNET_LIVE_PROOF=1 to run against public TON testnet liteservers")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	t.Cleanup(cancel)

	configURL := os.Getenv("BANKSTER_TON_TESTNET_GLOBAL_CONFIG_URL")
	if configURL == "" {
		configURL = liveTestnetConfigURL
	}
	config, err := liteclient.GetConfigFromUrl(ctx, configURL)
	if err != nil {
		t.Fatalf("fetch TON testnet liteserver config: %v", err)
	}

	rootHash, err := base64.StdEncoding.DecodeString(liveTestnetInitRoot)
	if err != nil {
		t.Fatalf("decode signed init_block root hash: %v", err)
	}
	fileHash, err := base64.StdEncoding.DecodeString(liveTestnetInitFile)
	if err != nil {
		t.Fatalf("decode signed init_block file hash: %v", err)
	}
	checkpoint := TrustedCheckpoint{
		Network: tonTestnetNetwork,
		Block: ton.BlockIDExt{
			Workchain: -1,
			Shard: math.MinInt64,
			SeqNo: liveTestnetInitSeqno,
			RootHash: rootHash,
			FileHash: fileHash,
		},
	}

	pool := liteclient.NewConnectionPool()
	t.Cleanup(pool.Stop)
	connectCtx, connectCancel := context.WithTimeout(ctx, 45*time.Second)
	defer connectCancel()
	if err := pool.AddConnectionsFromConfig(connectCtx, config); err != nil {
		t.Fatalf("connect to TON testnet liteservers: %v", err)
	}
	client, err := NewProofCheckedLiteClient(pool, checkpoint)
	if err != nil {
		t.Fatalf("construct proof-checked client from signed testnet init_block: %v", err)
	}
	return client, ctx
}

func TestLiveTONTestnetMasterchainProofFromSignedInitBlock(t *testing.T) {
	client, ctx := newLiveTestnetProofClient(t)
	head, err := client.CheckCurrentMasterchain(ctx)
	if err != nil {
		t.Fatalf("verify live testnet masterchain proof from signed init_block: %v", err)
	}
	if !validMasterchainBlockID(head) || head.SeqNo <= liveTestnetInitSeqno {
		t.Fatalf("live masterchain head is not later than the pinned init_block: %+v", head)
	}
	t.Logf("verified TON testnet masterchain head: seqno=%d", head.SeqNo)
}

func TestLiveTONTestnetIncomingDepositProof(t *testing.T) {
	client, ctx := newLiveTestnetProofClient(t)
	destinationText := os.Getenv("TON_TESTNET_LIVE_DESTINATION")
	if destinationText == "" {
		destinationText = liveTestnetExampleDestination
	}
	destination, err := address.ParseAddr(destinationText)
	if err != nil {
		t.Fatalf("parse live testnet destination: %v", err)
	}

	head, err := client.CheckCurrentMasterchain(ctx)
	if err != nil {
		t.Fatalf("authenticate live masterchain head before deposit lookup: %v", err)
	}
	historyAPI := pinnedMasterchainHistoryAPI{
		provedAccountHistoryAPI: client.api,
		masterchain:             head,
	}
	account, err := historyAPI.GetAccount(ctx, head, destination)
	if err != nil {
		t.Fatalf("read destination account state with masterchain proof: %v", err)
	}
	if account == nil || !account.IsActive || account.LastTxLT == 0 || len(account.LastTxHash) != 32 {
		t.Fatalf("testnet destination has no valid authenticated transaction-history anchor")
	}
	page, err := historyAPI.ListTransactions(ctx, destination, provedHistoryPageSize, account.LastTxLT, account.LastTxHash)
	if err != nil {
		t.Fatalf("read latest proof-checked account transaction page: %v", err)
	}
	if err := validateProvedTransactionPage(page, destination, account.LastTxLT, account.LastTxHash); err != nil {
		t.Fatalf("validate live proof-checked account transaction page: %v", err)
	}

	minimum := big.NewInt(1)
	var candidateHash []byte
	var candidateLT uint64
	if hashText := os.Getenv("TON_TESTNET_LIVE_TX_HASH"); hashText != "" {
		candidateHash, err = hex.DecodeString(hashText)
		if err != nil || len(candidateHash) != 32 {
			t.Fatalf("TON_TESTNET_LIVE_TX_HASH must be 64 hexadecimal characters")
		}
		ltText := os.Getenv("TON_TESTNET_LIVE_TX_LT")
		candidateLT, err = strconv.ParseUint(ltText, 10, 64)
		if err != nil || candidateLT == 0 {
			t.Fatalf("TON_TESTNET_LIVE_TX_LT must be a positive uint64 when TX_HASH is supplied")
		}
		if minimumText := os.Getenv("TON_TESTNET_LIVE_MIN_NANO"); minimumText != "" {
			var ok bool
			minimum, ok = new(big.Int).SetString(minimumText, 10)
			if !ok || minimum.Sign() <= 0 {
				t.Fatalf("TON_TESTNET_LIVE_MIN_NANO must be a positive integer")
			}
		}
	} else {
		// Discover a real, current inbound transfer from the proof-checked
		// account page. The explorer example supplies only a public address;
		// the transaction identity and semantics come from the liteserver proof.
		for _, tx := range page {
			if tx == nil || len(tx.Hash) != 32 || tx.LT == 0 {
				continue
			}
			if VerifyIncomingTONDeposit(tx, destination.Workchain(), destination, minimum) == nil {
				candidateHash = append([]byte(nil), tx.Hash...)
				candidateLT = tx.LT
				break
			}
		}
		if len(candidateHash) != 32 {
			t.Fatalf("no creditable inbound transfer found in the latest proof-checked page for %s; set TON_TESTNET_LIVE_DESTINATION to an active testnet address or provide TON_TESTNET_LIVE_TX_HASH and TON_TESTNET_LIVE_TX_LT", destination.String())
		}
	}

	observation, err := verifyIncomingTONDepositFromProvedAccountHistory(
		ctx, historyAPI, tonTestnetNetwork, destination, candidateHash, candidateLT, minimum,
	)
	if err != nil {
		t.Fatalf("verify real TON testnet deposit proof: %v", err)
	}
	if observation.Network != tonTestnetNetwork ||
		observation.LogicalTime != candidateLT ||
		!bytes.Equal(observation.TransactionHash, candidateHash) ||
		observation.AmountAtomic == nil ||
		observation.AmountAtomic.Cmp(minimum) < 0 ||
		len(observation.MasterchainRootHash) != 32 ||
		len(observation.MasterchainFileHash) != 32 {
		t.Fatalf("live proof returned incomplete or mismatched observation: %+v", observation)
	}
	t.Logf("verified real TON testnet deposit proof: tx=%s lt=%d seqno=%d amount_nano=%s; no ledger credit performed",
		hex.EncodeToString(observation.TransactionHash), observation.LogicalTime,
		observation.MasterchainSeqno, observation.AmountAtomic.String())
}
