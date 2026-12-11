package verifier

import (
	"crypto/ed25519"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/tlb"
	"github.com/xssnick/tonutils-go/ton"
	"github.com/xssnick/tonutils-go/tvm/cell"
)

var (
	ErrInvalidCatchainConfig = errors.New("TON Catchain config is invalid")
	ErrValidatorSetNotActive = errors.New("TON validator set is not active for the target block")
	ErrInvalidMasterchainBlockID = errors.New("TON masterchain block identity is invalid")
)

// ParseMainchainValidators parses ConfigParam 28 and ConfigParam 34, then
// delegates validator ordering (including Catchain V2 masterchain shuffling)
// to tonutils-go's protocol implementation. The caller must authenticate both
// config cells as part of a verified masterchain key-block/state chain before
// using the result to verify block signatures.
func ParseMainchainValidators(
	catchainConfigCell *cell.Cell,
	validatorSetCell *cell.Cell,
	targetBlock *ton.BlockIDExt,
	targetBlockGenUtime uint32,
	catchainSeqno uint32,
) (ParsedValidatorSet, error) {
	var result ParsedValidatorSet
	if catchainConfigCell == nil || validatorSetCell == nil {
		return result, ErrInvalidValidatorSetCell
	}
	if targetBlock == nil || targetBlock.Workchain != -1 ||
		targetBlock.Shard != -9223372036854775808 ||
		targetBlock.SeqNo == 0 || len(targetBlock.RootHash) != 32 || len(targetBlock.FileHash) != 32 {
		return result, ErrInvalidMasterchainBlockID
	}

	var catchainConfig tlb.CatchainConfig
	if err := tlb.Parse(&catchainConfig, catchainConfigCell); err != nil {
		return result, fmt.Errorf("%w: %v", ErrInvalidCatchainConfig, err)
	}
	var validatorSet tlb.ValidatorSetAny
	if err := tlb.Parse(&validatorSet, validatorSetCell); err != nil {
		return result, fmt.Errorf("%w: %v", ErrInvalidValidatorSetCell, err)
	}

	switch set := validatorSet.Validators.(type) {
	case tlb.ValidatorSet:
		result.UtimeSince, result.UtimeUntil = set.UTimeSince, set.UTimeUntil
		result.Total, result.Main = set.Total, set.Main
		if set.List == nil {
			return ParsedValidatorSet{}, ErrInvalidValidatorSetCell
		}
	case tlb.ValidatorSetExt:
		result.UtimeSince, result.UtimeUntil = set.UTimeSince, set.UTimeUntil
		result.Total, result.Main, result.TotalWeight = set.Total, set.Main, set.TotalWeight
		if set.List == nil {
			return ParsedValidatorSet{}, ErrInvalidValidatorSetCell
		}
	default:
		return ParsedValidatorSet{}, ErrUnsupportedValidatorSet
	}
	if result.UtimeSince >= result.UtimeUntil || targetBlockGenUtime < result.UtimeSince ||
		targetBlockGenUtime >= result.UtimeUntil || result.Total == 0 ||
		result.Main == 0 || result.Main > result.Total || result.Total > MaxValidatorSetEntries {
		return ParsedValidatorSet{}, ErrValidatorSetNotActive
	}

	// Run the independent strict parser as well: tonutils-go's selector sorts
	// the dictionary and applies Catchain shuffling, while this parser enforces
	// the complete dictionary count, contiguous indices, descriptor bounds,
	// and aggregate weight before any validator can be used for signatures.
	strictSet, err := ParseCurrentMasterchainValidatorSet(validatorSetCell)
	if err != nil {
		return ParsedValidatorSet{}, fmt.Errorf("%w: strict ConfigParam 34 validation: %v", ErrInvalidValidatorSetCell, err)
	}
	if strictSet.Total != result.Total || strictSet.Main != result.Main ||
		strictSet.UtimeSince != result.UtimeSince || strictSet.UtimeUntil != result.UtimeUntil ||
		strictSet.TotalWeight != result.TotalWeight {
		return ParsedValidatorSet{}, ErrInvalidValidatorSetCell
	}

	selected, err := ton.GetMainValidators(targetBlock, catchainConfig, validatorSet, catchainSeqno)
	if err != nil {
		return ParsedValidatorSet{}, fmt.Errorf("%w: %v", ErrInvalidValidatorSetCell, err)
	}
	if len(selected) != int(result.Main) {
		return ParsedValidatorSet{}, ErrInvalidValidatorSetCell
	}
	result.Validators = make([]Validator, 0, len(selected))
	for _, item := range selected {
		if item == nil || len(item.PublicKey.Key) != ed25519.PublicKeySize || item.Weight == 0 {
			return ParsedValidatorSet{}, ErrInvalidValidatorSetCell
		}
		key := append(ed25519.PublicKey(nil), item.PublicKey.Key...)
		id, err := TONValidatorNodeID(key)
		if err != nil {
			return ParsedValidatorSet{}, err
		}
		result.Validators = append(result.Validators, Validator{ID: id, PublicKey: key, Weight: item.Weight})
	}
	return result, nil
}
