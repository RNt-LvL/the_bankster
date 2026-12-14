package verifier

import (
	"crypto/ed25519"
	"crypto/rand"
	"testing"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

func buildValidatorSetCell(t *testing.T, keys []ed25519.PublicKey, weights []uint64, main uint16, totalWeight uint64) *cell.Cell {
	t.Helper()
	dict := cell.NewDict(16)
	for i, key := range keys {
		value := cell.BeginCell().
			MustStoreUInt(0x53, 8).
			MustStoreUInt(0x8e81278a, 32).
			MustStoreSlice(key, 256).
			MustStoreUInt(weights[i], 64).
			EndCell()
		keyCell := cell.BeginCell().MustStoreUInt(uint64(i), 16).EndCell()
		if err := dict.Set(keyCell, value); err != nil { t.Fatal(err) }
	}
	return cell.BeginCell().
		MustStoreUInt(0x12, 8).
		MustStoreUInt(100, 32).
		MustStoreUInt(200, 32).
		MustStoreUInt(uint64(len(keys)), 16).
		MustStoreUInt(uint64(main), 16).
		MustStoreUInt(totalWeight, 64).
		MustStoreUInt(1, 1).
		MustStoreRef(dict.AsCell()).
		EndCell()
}

func TestParseCurrentMasterchainValidatorSet(t *testing.T) {
	keys := make([]ed25519.PublicKey, 3)
	weights := []uint64{5, 3, 2}
	for i := range keys {
		_, private, err := ed25519.GenerateKey(rand.Reader)
		if err != nil { t.Fatal(err) }
		keys[i] = append(ed25519.PublicKey(nil), private.Public().(ed25519.PublicKey)...)
	}
	parsed, err := ParseCurrentMasterchainValidatorSet(buildValidatorSetCell(t, keys, weights, 2, 10))
	if err != nil { t.Fatal(err) }
	if parsed.Total != 3 || parsed.Main != 2 || parsed.TotalWeight != 10 || len(parsed.Validators) != 3 {
		t.Fatalf("unexpected parsed validator set: %+v", parsed)
	}
	if parsed.Validators[0].Weight != 5 || parsed.Validators[1].Weight != 3 || parsed.Validators[2].Weight != 2 {
		t.Fatalf("unexpected masterchain validator subset: %+v", parsed.Validators)
	}
}

func TestParseCurrentMasterchainValidatorSetRejectsInvalidInputs(t *testing.T) {
	if _, err := ParseCurrentMasterchainValidatorSet(nil); err == nil { t.Fatal("expected nil cell rejection") }
	other := cell.BeginCell().MustStoreUInt(0x11, 8).EndCell()
	if _, err := ParseCurrentMasterchainValidatorSet(other); err == nil { t.Fatal("expected unsupported legacy constructor rejection") }

	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil { t.Fatal(err) }
	key := private.Public().(ed25519.PublicKey)
	if _, err := ParseCurrentMasterchainValidatorSet(buildValidatorSetCell(t, []ed25519.PublicKey{key}, []uint64{7}, 1, 8)); err == nil {
		t.Fatal("expected aggregate weight mismatch rejection")
	}
	if _, err := ParseCurrentMasterchainValidatorSet(buildValidatorSetCell(t, []ed25519.PublicKey{key}, []uint64{7}, 2, 7)); err == nil {
		t.Fatal("expected main count greater than total rejection")
	}
}
