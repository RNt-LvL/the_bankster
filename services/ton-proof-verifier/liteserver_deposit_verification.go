package verifier

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"math/big"
	"time"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
)

var (
	ErrInvalidProvedDepositRequest = errors.New("invalid proof-checked TON deposit request")
	ErrProvedDepositNotFound       = errors.New("TON transaction is absent from the proved account history")
	ErrProvedDepositHistoryLimit   = errors.New("TON proved account history scan limit reached")
	ErrInvalidProvedAccountHistory = errors.New("invalid TON proved account transaction history")
)

const (
	provedHistoryPageSize = 50
	maxProvedHistoryScan  = 2000
	tonTestnetNetwork     = "ton-testnet"
)

// ProofCheckedLiteClient exposes only a narrow deposit-verification operation.
// Its API client is always constructed with ProofCheckPolicySecure and an
// operator-pinned testnet checkpoint. The underlying lite client is supplied by
// the caller and should use the official TON testnet liteserver configuration.
type ProofCheckedLiteClient struct {
	api        ton.APIClientWrapped
	network    string
	checkpoint ton.BlockIDExt
}

// NewProofCheckedLiteClient creates a secure TON testnet API client. The
// checkpoint must be independently authenticated and must never be copied
// from the same liteserver response being verified. The API client verifies
// masterchain proof continuity from this checkpoint.
func NewProofCheckedLiteClient(client ton.LiteClient, checkpoint TrustedCheckpoint) (*ProofCheckedLiteClient, error) {
	if client == nil {
		return nil, ErrCheckpointStoreUnavailable
	}
	if err := checkpoint.Validate(tonTestnetNetwork); err != nil {
		return nil, err
	}

	api := ton.NewAPIClient(client, ton.ProofCheckPolicySecure).WithRetryTimeout(0, 15*time.Second)
	api.SetTrustedBlock(&checkpoint.Block)
	return &ProofCheckedLiteClient{
		api:        api,
		network:    tonTestnetNetwork,
		checkpoint: checkpoint.Block,
	}, nil
}

// VerifiedTONDepositObservation is the result of a cryptographically
// proof-checked testnet account-history lookup. It is an observation only:
// it is not a ledger authorization, does not create a customer balance, and
// must not be used to represent mainnet funds.
type VerifiedTONDepositObservation struct {
	Network                 string
	Destination             string
	TransactionHash         []byte
	LogicalTime             uint64
	AmountAtomic            *big.Int
	MasterchainSeqno        uint32
	MasterchainRootHash     []byte
	MasterchainFileHash     []byte
	VerificationMethod      string
}

// VerifyIncomingTONDeposit finds an exact transaction in the destination
// account's history. It anchors the history at an account state proven against
// the current masterchain block, then walks the transaction hash chain backwards
// from that proven last-transaction hash. tonutils-go's Secure API policy checks
// the masterchain proof chain from the operator-pinned checkpoint; GetAccount
// verifies the account/shard state proof; ListTransactions verifies every
// transaction hash against the previous hash in the proved account history.
//
// This avoids trusting an indexer's transaction record or accepting a
// provider-supplied block hash. It deliberately does not write a proof record,
// post a ledger entry, or enable customer deposit credit.
func (c *ProofCheckedLiteClient) VerifyIncomingTONDeposit(
	ctx context.Context,
	destination *address.Address,
	transactionHash []byte,
	logicalTime uint64,
	minimumAmountNano *big.Int,
) (VerifiedTONDepositObservation, error) {
	if c == nil || c.api == nil || c.network != tonTestnetNetwork ||
		destination == nil || destination.IsAddrNone() || destination.Anycast() != nil ||
		destination.BitsLen() != 256 || len(destination.Data()) != 32 ||
		len(transactionHash) != 32 || logicalTime == 0 ||
		minimumAmountNano == nil || minimumAmountNano.Sign() <= 0 {
		return VerifiedTONDepositObservation{}, ErrInvalidProvedDepositRequest
	}

	// Keep all reads for this verification on one liteserver. This prevents
	// a load-balanced pool from mixing nodes at different sync heights.
	stickyCtx := c.api.Client().StickyContext(ctx)

	// Do not call CurrentMasterchainInfo directly here: the SDK may reuse a
	// cached trusted head without re-verifying it from our immutable operator
	// checkpoint. Run the full pinned-checkpoint and freshness gate first.
	masterchain, err := c.CheckCurrentMasterchain(stickyCtx)
	if err != nil {
		return VerifiedTONDepositObservation{}, fmt.Errorf("authenticate fresh TON masterchain head: %w", err)
	}
	historyAPI := pinnedMasterchainHistoryAPI{
		provedAccountHistoryAPI: c.api,
		masterchain:             masterchain,
	}
	return verifyIncomingTONDepositFromProvedAccountHistory(
		stickyCtx, historyAPI, c.network, destination, transactionHash,
		logicalTime, minimumAmountNano,
	)
}

type provedAccountHistoryAPI interface {
	CurrentMasterchainInfo(context.Context) (*ton.BlockIDExt, error)
	GetAccount(context.Context, *ton.BlockIDExt, *address.Address) (*tlb.Account, error)
	ListTransactions(context.Context, *address.Address, uint32, uint64, []byte) ([]*tlb.Transaction, error)
}

// pinnedMasterchainHistoryAPI binds account-state/history reads to the exact
// masterchain head already authenticated from the immutable operator pin.
type pinnedMasterchainHistoryAPI struct {
	provedAccountHistoryAPI
	masterchain *ton.BlockIDExt
}

func (p pinnedMasterchainHistoryAPI) CurrentMasterchainInfo(context.Context) (*ton.BlockIDExt, error) {
	if p.masterchain == nil {
		return nil, ErrInvalidProvedAccountHistory
	}
	return p.masterchain, nil
}

func verifyIncomingTONDepositFromProvedAccountHistory(
	ctx context.Context,
	api provedAccountHistoryAPI,
	network string,
	destination *address.Address,
	transactionHash []byte,
	logicalTime uint64,
	minimumAmountNano *big.Int,
) (VerifiedTONDepositObservation, error) {
	if api == nil || network != tonTestnetNetwork ||
		destination == nil || destination.IsAddrNone() || destination.Anycast() != nil ||
		destination.BitsLen() != 256 || len(destination.Data()) != 32 ||
		len(transactionHash) != 32 || logicalTime == 0 ||
		minimumAmountNano == nil || minimumAmountNano.Sign() <= 0 {
		return VerifiedTONDepositObservation{}, ErrInvalidProvedDepositRequest
	}

	masterchain, err := api.CurrentMasterchainInfo(ctx)
	if err != nil {
		return VerifiedTONDepositObservation{}, fmt.Errorf("verify current TON masterchain from trusted checkpoint: %w", err)
	}
	if !validMasterchainBlockID(masterchain) {
		return VerifiedTONDepositObservation{}, ErrInvalidProvedAccountHistory
	}

	account, err := api.GetAccount(ctx, masterchain, destination)
	if err != nil {
		return VerifiedTONDepositObservation{}, fmt.Errorf("verify destination account state at masterchain block: %w", err)
	}
	if account == nil || !account.IsActive || account.LastTxLT == 0 {
		return VerifiedTONDepositObservation{}, ErrProvedDepositNotFound
	}
	if len(account.LastTxHash) != 32 {
		return VerifiedTONDepositObservation{}, ErrInvalidProvedAccountHistory
	}

	cursorLT := account.LastTxLT
	cursorHash := append([]byte(nil), account.LastTxHash...)
	scanned := 0

	for scanned < maxProvedHistoryScan {
		remaining := maxProvedHistoryScan - scanned
		pageSize := provedHistoryPageSize
		if remaining < pageSize {
			pageSize = remaining
		}

		page, err := api.ListTransactions(ctx, destination, uint32(pageSize), cursorLT, cursorHash)
		if errors.Is(err, ton.ErrNoTransactionsWereFound) {
			return VerifiedTONDepositObservation{}, ErrProvedDepositNotFound
		}
		if err != nil {
			return VerifiedTONDepositObservation{}, fmt.Errorf("read proof-checked TON account transaction history: %w", err)
		}
		if len(page) == 0 || len(page) > pageSize {
			return VerifiedTONDepositObservation{}, ErrInvalidProvedAccountHistory
		}
		if err := validateProvedTransactionPage(page, destination, cursorLT, cursorHash); err != nil {
			return VerifiedTONDepositObservation{}, err
		}

		for _, tx := range page {
			if tx.LT != logicalTime {
				continue
			}
			if !bytes.Equal(tx.Hash, transactionHash) {
				return VerifiedTONDepositObservation{}, ErrDepositTransactionMismatch
			}
			if err := VerifyIncomingTONDeposit(tx, destination.Workchain(), destination, minimumAmountNano); err != nil {
				return VerifiedTONDepositObservation{}, err
			}
			amount := new(big.Int).Set(tx.IO.In.AsInternal().Amount.Nano())
			return VerifiedTONDepositObservation{
				Network:             network,
				Destination:         destination.String(),
				TransactionHash:     append([]byte(nil), tx.Hash...),
				LogicalTime:         tx.LT,
				AmountAtomic:        amount,
				MasterchainSeqno:    masterchain.SeqNo,
				MasterchainRootHash: append([]byte(nil), masterchain.RootHash...),
				MasterchainFileHash: append([]byte(nil), masterchain.FileHash...),
				VerificationMethod:  "secure-liteserver-proved-account-history",
			}, nil
		}

		scanned += len(page)
		oldest := page[0]
		// All transactions in this page are newer than the requested LT.
		// Older pages cannot contain the requested transaction.
		if logicalTime >= oldest.LT {
			return VerifiedTONDepositObservation{}, ErrProvedDepositNotFound
		}
		if oldest.PrevTxLT == 0 {
			return VerifiedTONDepositObservation{}, ErrProvedDepositNotFound
		}
		if oldest.PrevTxLT >= oldest.LT || len(oldest.PrevTxHash) != 32 {
			return VerifiedTONDepositObservation{}, ErrInvalidProvedAccountHistory
		}
		cursorLT = oldest.PrevTxLT
		cursorHash = append(cursorHash[:0], oldest.PrevTxHash...)
	}

	return VerifiedTONDepositObservation{}, ErrProvedDepositHistoryLimit
}

func validMasterchainBlockID(block *ton.BlockIDExt) bool {
	return block != nil &&
		block.Workchain == address.MasterchainID &&
		block.Shard == -9223372036854775808 &&
		block.SeqNo > 0 &&
		len(block.RootHash) == 32 &&
		len(block.FileHash) == 32
}

// validateProvedTransactionPage checks the ordering and cursor continuity of
// the already proof-checked result. This is defense in depth around the SDK's
// transaction-hash-chain validation.
func validateProvedTransactionPage(
	page []*tlb.Transaction,
	destination *address.Address,
	cursorLT uint64,
	cursorHash []byte,
) error {
	if len(page) == 0 || destination == nil || len(cursorHash) != 32 {
		return ErrInvalidProvedAccountHistory
	}
	newest := page[len(page)-1]
	if newest == nil || newest.LT != cursorLT || !bytes.Equal(newest.Hash, cursorHash) {
		return ErrInvalidProvedAccountHistory
	}

	for i, tx := range page {
		if tx == nil || tx.LT == 0 || len(tx.Hash) != 32 ||
			len(tx.AccountAddr) != 32 || !bytes.Equal(tx.AccountAddr, destination.Data()) {
			return ErrInvalidProvedAccountHistory
		}
		// Bind the parsed transaction fields to the hash returned by the
		// proof-checked SDK. The account-history chain is only meaningful if
		// the locally serialized transaction reproduces that exact hash.
		canonicalCell, err := tlb.ToCell(tx)
		if err != nil || !bytes.Equal(canonicalCell.Hash(), tx.Hash) {
			return ErrInvalidProvedAccountHistory
		}
		if i == 0 {
			continue
		}
		previous := page[i-1]
		if tx.LT <= previous.LT ||
			tx.PrevTxLT != previous.LT ||
			!bytes.Equal(tx.PrevTxHash, previous.Hash) {
			return ErrInvalidProvedAccountHistory
		}
	}
	return nil
}
