package verifier

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"hash/crc32"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tl"
	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

func TestParseMainchainValidatorsUsesCatchainConfig(t *testing.T) {
	publicKeys := make([]ed25519.PublicKey, 3)
	weights := []uint64{5, 3, 2}
	dict := cell.NewDict(16)
	for i := range publicKeys {
		_, privateKey, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			t.Fatal(err)
		}
		publicKeys[i] = append(ed25519.PublicKey(nil), privateKey.Public().(ed25519.PublicKey)...)
		value := cell.BeginCell().
			MustStoreUInt(0x73, 8).
			MustStoreUInt(0x8e81278a, 32).
			MustStoreSlice(publicKeys[i], 256).
			MustStoreUInt(weights[i], 64).
			MustStoreSlice(make([]byte, 32), 256).
			EndCell()
		key := cell.BeginCell().MustStoreUInt(uint64(i), 16).EndCell()
		if err := dict.Set(key, value); err != nil {
			t.Fatal(err)
		}
	}
	validatorSet := cell.BeginCell().
		MustStoreUInt(0x12, 8).
		MustStoreUInt(100, 32).
		MustStoreUInt(200, 32).
		MustStoreUInt(3, 16).
		MustStoreUInt(2, 16).
		MustStoreUInt(10, 64).
		MustStoreUInt(1, 1).
		MustStoreRef(dict.AsCell()).
		EndCell()
	catchainConfig := cell.BeginCell().
		MustStoreUInt(0xc1, 8).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		EndCell()
	block := &ton.BlockIDExt{
		Workchain: -1,
		Shard:     -9223372036854775808,
		SeqNo:     123,
		RootHash:  make([]byte, 32),
		FileHash:  make([]byte, 32),
	}
	parsed, err := ParseMainchainValidators(catchainConfig, validatorSet, block, 150, 7)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.Total != 3 || parsed.Main != 2 || len(parsed.Validators) != 2 {
		t.Fatalf("unexpected selected validator set: %+v", parsed)
	}
	if parsed.Validators[0].Weight != 5 || parsed.Validators[1].Weight != 3 {
		t.Fatalf("unexpected validator ordering: %+v", parsed.Validators)
	}

	// Catchain V2 may shuffle the masterchain validator order. The selector
	// must follow the protocol PRNG rather than blindly taking dictionary order.
	shuffledCatchain := cell.BeginCell().
		MustStoreUInt(0xc2, 8).
		MustStoreUInt(0, 7).
		MustStoreUInt(1, 1).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		EndCell()
	shuffled, err := ParseMainchainValidators(shuffledCatchain, validatorSet, block, 150, 7)
	if err != nil {
		t.Fatal(err)
	}
	if len(shuffled.Validators) != 2 {
		t.Fatalf("unexpected shuffled validator count: %d", len(shuffled.Validators))
	}
	if shuffled.Validators[0].ID == shuffled.Validators[1].ID {
		t.Fatal("shuffled validator selection returned a duplicate")
	}
}

func TestMainchainValidatorSelectionHashVector(t *testing.T) {
  weights := []uint64{5, 3, 2}
  dict := cell.NewDict(16)
  for i := range weights {
    publicKey := make([]byte, 32)
    adnlAddress := make([]byte, 32)
    for j := range publicKey { publicKey[j] = byte(i + 1) }
    for j := range adnlAddress { adnlAddress[j] = byte(i + 11) }
    value := cell.BeginCell().
      MustStoreUInt(0x73, 8).
      MustStoreUInt(0x8e81278a, 32).
      MustStoreSlice(publicKey, 256).
      MustStoreUInt(weights[i], 64).
      MustStoreSlice(adnlAddress, 256).
      EndCell()
    key := cell.BeginCell().MustStoreUInt(uint64(i), 16).EndCell()
    if err := dict.Set(key, value); err != nil { t.Fatal(err) }
  }
  validatorSetCell := cell.BeginCell().
    MustStoreUInt(0x12, 8).
    MustStoreUInt(100, 32).
    MustStoreUInt(200, 32).
    MustStoreUInt(3, 16).
    MustStoreUInt(2, 16).
    MustStoreUInt(10, 64).
    MustStoreUInt(1, 1).
    MustStoreRef(dict.AsCell()).
    EndCell()
  catchainCell := cell.BeginCell().
    MustStoreUInt(0xc2, 8).
    MustStoreUInt(0, 7).
    MustStoreUInt(1, 1).
    MustStoreUInt(10, 32).
    MustStoreUInt(10, 32).
    MustStoreUInt(10, 32).
    MustStoreUInt(10, 32).
    EndCell()

  validatorSetSlice, err := validatorSetCell.BeginParse()
  if err != nil { t.Fatal(err) }
  var validatorSet tlb.ValidatorSetAny
  if err := tlb.LoadFromCell(&validatorSet, validatorSetSlice); err != nil { t.Fatal(err) }
  catchainSlice, err := catchainCell.BeginParse()
  if err != nil { t.Fatal(err) }
  var catchainConfig tlb.CatchainConfig
  if err := tlb.LoadFromCell(&catchainConfig, catchainSlice); err != nil { t.Fatal(err) }
  block := &ton.BlockIDExt{Workchain: -1, Shard: -9223372036854775808, SeqNo: 123, RootHash: make([]byte, 32), FileHash: make([]byte, 32)}
  selected, err := ton.GetMainValidators(block, catchainConfig, validatorSet, 7)
  if err != nil { t.Fatal(err) }

  order := make([]string, len(selected))
  items := make([]ton.ValidatorItemHashable, len(selected))
  for i, validator := range selected {
    order[i] = hex.EncodeToString(validator.PublicKey.Key)
    items[i] = ton.ValidatorItemHashable{Key: validator.PublicKey.Key, Weight: validator.Weight, Addr: validator.ADNLAddr}
  }
  serialized, err := tl.Serialize(ton.ValidatorSetHashable{CCSeqno: 7, Validators: items}, true)
  if err != nil { t.Fatal(err) }
  hashShort := crc32.Checksum(serialized, crc32.MakeTable(crc32.Castagnoli))
  t.Logf("TON_MAINCHAIN_SELECTION_VECTOR order=%v hashShort=%d serialized=%x", order, hashShort, serialized)
}

func TestParseMainchainValidatorsRejectsInactiveOrInvalidInputs(t *testing.T) {
	validCatchain := cell.BeginCell().
		MustStoreUInt(0xc1, 8).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		MustStoreUInt(10, 32).
		EndCell()
	validBlock := &ton.BlockIDExt{
		Workchain: -1,
		Shard:     -9223372036854775808,
		SeqNo:     1,
		RootHash:  make([]byte, 32),
		FileHash:  make([]byte, 32),
	}
	if _, err := ParseMainchainValidators(validCatchain, nil, validBlock, 150, 1); err == nil {
		t.Fatal("expected missing validator config rejection")
	}
	if _, err := ParseMainchainValidators(validCatchain, cell.BeginCell().MustStoreUInt(0x11, 8).EndCell(), validBlock, 150, 1); err == nil {
		t.Fatal("expected unsupported validator config rejection")
	}
	if _, err := ParseMainchainValidators(validCatchain, cell.BeginCell().MustStoreUInt(0x12, 8).EndCell(), validBlock, 150, 1); err == nil {
		t.Fatal("expected malformed validator config rejection")
	}
}
