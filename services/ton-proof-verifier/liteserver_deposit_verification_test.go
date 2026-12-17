package verifier

import (
	"bytes"
	"context"
	"errors"
	"math/big"
	"testing"

	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
)

type historyPage struct {
	lt   uint64
	hash []byte
	txs  []*tlb.Transaction
}

type mockProvedAccountHistoryAPI struct {
	master *ton.BlockIDExt
	account *tlb.Account
	pages []historyPage
	calls int
}

func (m *mockProvedAccountHistoryAPI) CurrentMasterchainInfo(context.Context) (*ton.BlockIDExt, error) {
	return m.master, nil
}

func (m *mockProvedAccountHistoryAPI) GetAccount(context.Context, *ton.BlockIDExt, *address.Address) (*tlb.Account, error) {
	return m.account, nil
}

func (m *mockProvedAccountHistoryAPI) ListTransactions(_ context.Context, _ *address.Address, _ uint32, lt uint64, hash []byte) ([]*tlb.Transaction, error) {
	if m.calls >= len(m.pages) {
		return nil, ton.ErrNoTransactionsWereFound
	}
	page := m.pages[m.calls]
	m.calls++
	if lt != page.lt || !bytes.Equal(hash, page.hash) {
		return nil, ErrInvalidProvedAccountHistory
	}
	return page.txs, nil
}

func validMasterchainID() *ton.BlockIDExt {
	return &ton.BlockIDExt{
		Workchain: -1,
		Shard: -9223372036854775808,
		SeqNo: 100,
		RootHash: bytes32(0xa1),
		FileHash: bytes32(0xa2),
	}
}

func validHistoryDeposit() (*tlb.Transaction, *address.Address, *big.Int) {
	tx, destination, minimum := validIncomingDeposit()
	tx.LT = 10
	tx.PrevTxLT = 5
	tx.PrevTxHash = bytes32(0x05)
	tx.OrigStatus = tlb.AccountStatusUninit
	tx.EndStatus = tlb.AccountStatusActive
	tx.TotalFees = tlb.CurrencyCollection{Coins: tlb.FromNanoTON(big.NewInt(0))}
	tx.StateUpdate = tlb.HashUpdate{OldHash: bytes32(0x31), NewHash: bytes32(0x32)}
	tx.Description.(*tlb.TransactionDescriptionOrdinary).ComputePhase = tlb.ComputePhase{
		Phase: tlb.ComputePhaseSkipped{Reason: tlb.ComputeSkipReason{Type: tlb.ComputeSkipReasonNoState}},
	}
	setCanonicalHistoryHash(tx)
	return tx, destination, minimum
}

func setCanonicalHistoryHash(tx *tlb.Transaction) {
	canonical, err := tlb.ToCell(tx)
	if err != nil {
		panic(err)
	}
	tx.Hash = canonical.Hash()
}

func TestVerifyIncomingTONDepositFromProvedHistoryAcceptsExactTransaction(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	newer := *target
	newer.LT = 20
	newer.PrevTxLT = target.LT
	newer.PrevTxHash = append([]byte(nil), target.Hash...)
	setCanonicalHistoryHash(&newer)
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: newer.LT, LastTxHash: newer.Hash},
		pages: []historyPage{{
			lt: newer.LT,
			hash: newer.Hash,
			txs: []*tlb.Transaction{target, &newer},
		}},
	}

	result, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if err != nil {
		t.Fatalf("valid proved deposit rejected: %v", err)
	}
	if result.Network != tonTestnetNetwork || result.LogicalTime != target.LT ||
		!bytes.Equal(result.TransactionHash, target.Hash) ||
		result.AmountAtomic.Cmp(big.NewInt(2_000_000_000)) != 0 ||
		result.MasterchainSeqno != 100 {
		t.Fatalf("unexpected verified observation: %+v", result)
	}
	if api.calls != 1 {
		t.Fatalf("expected one history page, got %d", api.calls)
	}
}

func TestVerifyIncomingTONDepositFromProvedHistoryPaginatesToOlderTransaction(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	newer := *target
	newer.LT = 20
	newer.PrevTxLT = target.LT
	newer.PrevTxHash = append([]byte(nil), target.Hash...)
	setCanonicalHistoryHash(&newer)
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: newer.LT, LastTxHash: newer.Hash},
		pages: []historyPage{
			{lt: newer.LT, hash: newer.Hash, txs: []*tlb.Transaction{&newer}},
			{lt: target.LT, hash: target.Hash, txs: []*tlb.Transaction{target}},
		},
	}

	result, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if err != nil {
		t.Fatalf("valid older proved deposit rejected: %v", err)
	}
	if result.LogicalTime != target.LT || api.calls != 2 {
		t.Fatalf("expected exact older transaction after two pages, got %+v and %d calls", result, api.calls)
	}
}

func TestVerifyIncomingTONDepositFromProvedHistoryRejectsSameLTWrongHash(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	wrong := *target
	wrong.LT = target.LT
	wrong.PrevTxHash = bytes32(0x77)
	setCanonicalHistoryHash(&wrong)
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: wrong.LT, LastTxHash: wrong.Hash},
		pages: []historyPage{{lt: wrong.LT, hash: wrong.Hash, txs: []*tlb.Transaction{&wrong}}},
	}

	_, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if !errors.Is(err, ErrDepositTransactionMismatch) {
		t.Fatalf("expected transaction identity mismatch, got %v", err)
	}
}


func TestVerifyIncomingTONDepositFromProvedHistoryRejectsParsedTransactionHashMismatch(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	tampered := *target
	internal := *target.IO.In.AsInternal()
	internal.Amount = tlb.FromNanoTON(big.NewInt(9_000_000_000))
	tampered.IO.In = &tlb.Message{MsgType: tlb.MsgTypeInternal, Msg: &internal}
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: tampered.LT, LastTxHash: append([]byte(nil), target.Hash...)},
		pages: []historyPage{{lt: tampered.LT, hash: target.Hash, txs: []*tlb.Transaction{&tampered}}},
	}
	_, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if !errors.Is(err, ErrInvalidProvedAccountHistory) {
		t.Fatalf("expected parsed transaction/hash mismatch rejection, got %v", err)
	}
}

func TestVerifyIncomingTONDepositFromProvedHistoryRejectsBrokenHashChain(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	newer := *target
	newer.LT = 20
	newer.PrevTxLT = target.LT
	newer.PrevTxHash = bytes32(0xee)
	setCanonicalHistoryHash(&newer)
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: newer.LT, LastTxHash: newer.Hash},
		pages: []historyPage{{lt: newer.LT, hash: newer.Hash, txs: []*tlb.Transaction{target, &newer}}},
	}

	_, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if !errors.Is(err, ErrInvalidProvedAccountHistory) {
		t.Fatalf("expected broken history rejection, got %v", err)
	}
}

func TestVerifyIncomingTONDepositFromProvedHistoryRejectsInvalidAccountAnchor(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: 20, LastTxHash: []byte{1, 2, 3}},
	}

	_, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if !errors.Is(err, ErrInvalidProvedAccountHistory) {
		t.Fatalf("expected invalid account anchor rejection, got %v", err)
	}
}

func TestVerifyIncomingTONDepositFromProvedHistoryRejectsWrongNetworkAndInvalidInputs(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	api := &mockProvedAccountHistoryAPI{master: validMasterchainID()}

	_, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, "ton-mainnet", destination, target.Hash, target.LT, minimum,
	)
	if !errors.Is(err, ErrInvalidProvedDepositRequest) {
		t.Fatalf("expected mainnet request rejection, got %v", err)
	}
	_, err = verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination, target.Hash[:31], target.LT, minimum,
	)
	if !errors.Is(err, ErrInvalidProvedDepositRequest) {
		t.Fatalf("expected malformed transaction hash rejection, got %v", err)
	}
}

func TestNewProofCheckedLiteClientRejectsNilLiteClient(t *testing.T) {
	checkpoint := TrustedCheckpoint{
		Network: tonTestnetNetwork,
		Block: *validMasterchainID(),
	}
	if _, err := NewProofCheckedLiteClient(nil, checkpoint); !errors.Is(err, ErrCheckpointStoreUnavailable) {
		t.Fatalf("expected nil lite client rejection, got %v", err)
	}
}

func TestProofCheckedLiteClientRequiresTestnetCheckpoint(t *testing.T) {
	checkpoint := TrustedCheckpoint{
		Network: "ton-mainnet",
		Block: *validMasterchainID(),
	}
	if err := checkpoint.Validate(tonTestnetNetwork); !errors.Is(err, ErrUntrustedNetwork) {
		t.Fatalf("expected mainnet checkpoint rejection, got %v", err)
	}
}


func TestPinnedMasterchainHistoryAPIReturnsAuthenticatedHead(t *testing.T) {
	underlying := &mockProvedAccountHistoryAPI{master: validMasterchainID()}
	authenticated := validMasterchainID()
	authenticated.SeqNo = 101
	authenticated.RootHash = bytes32(0xb1)
	api := pinnedMasterchainHistoryAPI{
		provedAccountHistoryAPI: underlying,
		masterchain:             authenticated,
	}

	got, err := api.CurrentMasterchainInfo(context.Background())
	if err != nil {
		t.Fatalf("authenticated head was rejected: %v", err)
	}
	if got != authenticated || got.SeqNo != 101 || !bytes.Equal(got.RootHash, authenticated.RootHash) {
		t.Fatalf("adapter did not return the authenticated head: got %+v", got)
	}
	if underlying.master.SeqNo == got.SeqNo {
		t.Fatal("adapter unexpectedly returned the underlying unpinned head")
	}
}

func TestPinnedMasterchainHistoryAPIRejectsNilAuthenticatedHead(t *testing.T) {
	api := pinnedMasterchainHistoryAPI{
		provedAccountHistoryAPI: &mockProvedAccountHistoryAPI{master: validMasterchainID()},
	}
	if _, err := api.CurrentMasterchainInfo(context.Background()); !errors.Is(err, ErrInvalidProvedAccountHistory) {
		t.Fatalf("expected nil authenticated head rejection, got %v", err)
	}
}

func TestVerifyIncomingTONDepositFromProvedHistoryRejectsTransactionAbsentFromCurrentCanonicalHistory(t *testing.T) {
	target, destination, minimum := validHistoryDeposit()
	// The authenticated account state points at the current canonical head.
	// The candidate is not present in the canonical history returned from that
	// head (for example, it was observed on a fork that was later reorganized).
	canonicalHead := &tlb.Transaction{
		AccountAddr: append([]byte(nil), destination.Data()...),
		LT: 20,
		Hash: bytes32(0x20),
		PrevTxLT: 0,
		PrevTxHash: make([]byte, 32),
	}
	setCanonicalHistoryHash(canonicalHead)
	api := &mockProvedAccountHistoryAPI{
		master: validMasterchainID(),
		account: &tlb.Account{IsActive: true, LastTxLT: canonicalHead.LT, LastTxHash: canonicalHead.Hash},
		pages: []historyPage{{lt: canonicalHead.LT, hash: canonicalHead.Hash, txs: []*tlb.Transaction{canonicalHead}}},
	}

	_, err := verifyIncomingTONDepositFromProvedAccountHistory(
		context.Background(), api, tonTestnetNetwork, destination,
		target.Hash, target.LT, minimum,
	)
	if !errors.Is(err, ErrProvedDepositNotFound) {
		t.Fatalf("candidate absent from current authenticated account history must not be accepted; got %v", err)
	}
	if api.calls != 1 {
		t.Fatalf("expected one canonical history page, got %d", api.calls)
	}
}

