package verifier

import (
	"crypto/ed25519"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tvm/cell"
)

const MaxValidatorSetEntries = 4096

var (
	ErrInvalidValidatorSetCell = errors.New("TON validator-set cell is invalid")
	ErrUnsupportedValidatorSet = errors.New("TON validator-set constructor is unsupported")
	ErrValidatorSetTooLarge = errors.New("TON validator set exceeds the entry limit")
)

// ParsedValidatorSet is extracted from ConfigParam 34 of a masterchain state.
// The caller MUST authenticate the containing masterchain state and key-block
// lineage before using these validators to verify signatures.
type ParsedValidatorSet struct {
	UtimeSince uint32
	UtimeUntil uint32
	Total uint16
	Main uint16
	TotalWeight uint64
	Validators []Validator
}

// ParseCurrentMasterchainValidatorSet parses the extended ValidatorSet TL-B
// constructor (validators_ext#12) used by ConfigParam 34. It validates the
// dictionary shape, contiguous indices, public-key constructor, key-derived
// node IDs, entry counts, time interval, and aggregate weight.
//
// It returns the complete raw validator list. Do not treat dictionary order as
// the signing order; use ParseMainchainValidators with ConfigParam 28 to apply
// Catchain's masterchain validator selection and optional shuffling.
// This parser does NOT authenticate the config cell, its masterchain state,
// or the key block that committed it.
func ParseCurrentMasterchainValidatorSet(configParam34 *cell.Cell) (ParsedValidatorSet, error) {
	var result ParsedValidatorSet
	if configParam34 == nil {
		return result, ErrInvalidValidatorSetCell
	}
	s, err := configParam34.BeginParse()
	if err != nil {
		return result, fmt.Errorf("%w: %v", ErrInvalidValidatorSetCell, err)
	}
	constructor, err := s.LoadUInt(8)
	if err != nil {
		return result, fmt.Errorf("%w: missing constructor", ErrInvalidValidatorSetCell)
	}
	if constructor != 0x12 {
		return result, fmt.Errorf("%w: got 0x%x", ErrUnsupportedValidatorSet, constructor)
	}
	since, err := s.LoadUInt(32)
	if err != nil { return result, fmt.Errorf("%w: utime_since", ErrInvalidValidatorSetCell) }
	until, err := s.LoadUInt(32)
	if err != nil { return result, fmt.Errorf("%w: utime_until", ErrInvalidValidatorSetCell) }
	total, err := s.LoadUInt(16)
	if err != nil { return result, fmt.Errorf("%w: total", ErrInvalidValidatorSetCell) }
	main, err := s.LoadUInt(16)
	if err != nil { return result, fmt.Errorf("%w: main", ErrInvalidValidatorSetCell) }
	totalWeight, err := s.LoadUInt(64)
	if err != nil { return result, fmt.Errorf("%w: total_weight", ErrInvalidValidatorSetCell) }
	if s.BitsLeft() != 1 || s.RefsNum() != 1 || since >= until || total == 0 || main == 0 || main > total {
		return result, ErrInvalidValidatorSetCell
	}
	dict, err := s.LoadDict(16)
	if err != nil || s.BitsLeft() != 0 || s.RefsNum() != 0 {
		return result, fmt.Errorf("%w: validator dictionary", ErrInvalidValidatorSetCell)
	}
	items, err := dict.LoadAll()
	if err != nil || len(items) != int(total) {
		return result, fmt.Errorf("%w: dictionary entry count", ErrInvalidValidatorSetCell)
	}
	if len(items) > MaxValidatorSetEntries {
		return result, ErrValidatorSetTooLarge
	}

	result = ParsedValidatorSet{
		UtimeSince: uint32(since), UtimeUntil: uint32(until),
		Total: uint16(total), Main: uint16(main), TotalWeight: totalWeight,
		Validators: make([]Validator, 0, int(total)),
	}
	var computedWeight uint64
	for index, item := range items {
		key, keyErr := item.Key.LoadUInt(16)
		if keyErr != nil || item.Key.BitsLeft() != 0 || item.Key.RefsNum() != 0 || key != uint64(index) {
			return ParsedValidatorSet{}, fmt.Errorf("%w: non-contiguous validator index", ErrInvalidValidatorSetCell)
		}
		value := item.Value
		tag, loadErr := value.LoadUInt(8)
		if loadErr != nil || (tag != 0x53 && tag != 0x73) {
			return ParsedValidatorSet{}, fmt.Errorf("%w: validator descriptor tag", ErrInvalidValidatorSetCell)
		}
		pubkeyTag, loadErr := value.LoadUInt(32)
		if loadErr != nil || pubkeyTag != 0x8e81278a {
			return ParsedValidatorSet{}, fmt.Errorf("%w: Ed25519 public-key constructor", ErrInvalidValidatorSetCell)
		}
		pubkeyBytes, loadErr := value.LoadSlice(256)
		if loadErr != nil || len(pubkeyBytes) != ed25519.PublicKeySize {
			return ParsedValidatorSet{}, fmt.Errorf("%w: public key", ErrInvalidValidatorSetCell)
		}
		weight, loadErr := value.LoadUInt(64)
		if loadErr != nil || weight == 0 {
			return ParsedValidatorSet{}, fmt.Errorf("%w: validator weight", ErrInvalidValidatorSetCell)
		}
		if tag == 0x73 {
			if _, loadErr = value.LoadSlice(256); loadErr != nil {
				return ParsedValidatorSet{}, fmt.Errorf("%w: ADNL address", ErrInvalidValidatorSetCell)
			}
		}
		if value.BitsLeft() != 0 || value.RefsNum() != 0 {
			return ParsedValidatorSet{}, fmt.Errorf("%w: trailing descriptor data", ErrInvalidValidatorSetCell)
		}
		if ^uint64(0)-computedWeight < weight {
			return ParsedValidatorSet{}, ErrInvalidValidatorSetCell
		}
		computedWeight += weight

		publicKey := ed25519.PublicKey(append([]byte(nil), pubkeyBytes...))
		id, idErr := TONValidatorNodeID(publicKey)
		if idErr != nil {
			return ParsedValidatorSet{}, fmt.Errorf("%w: validator identity", ErrInvalidValidatorSetCell)
		}
		result.Validators = append(result.Validators, Validator{ID: id, PublicKey: publicKey, Weight: weight})
	}
	if computedWeight != totalWeight || len(result.Validators) != int(total) {
		return ParsedValidatorSet{}, fmt.Errorf("%w: aggregate weight mismatch", ErrInvalidValidatorSetCell)
	}
	return result, nil
}

