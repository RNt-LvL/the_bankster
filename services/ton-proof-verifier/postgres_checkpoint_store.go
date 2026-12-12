package verifier

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/xssnick/tonutils-go/ton"
)

var ErrCheckpointNotProvisioned = errors.New("operator-pinned TON checkpoint is not provisioned")

// PostgresCheckpointStore uses narrowly scoped SECURITY DEFINER functions.
// The database login must be a dedicated verifier identity granted membership
// in bankster_ton_verifier; never use bankster_runtime or bankster_rls_definer.
type PostgresCheckpointStore struct {
	DB *sql.DB
}

func (s PostgresCheckpointStore) Load(ctx context.Context, network string) (TrustedCheckpoint, error) {
	if s.DB == nil || (network != "ton-mainnet" && network != "ton-testnet") {
		return TrustedCheckpoint{}, ErrCheckpointStoreUnavailable
	}
	var loaded TrustedCheckpoint
	var workchain int32
	var shard int64
	var seqno int64
	err := s.DB.QueryRowContext(ctx,
		`SELECT network, workchain, shard, masterchain_seqno, root_hash, file_hash
		   FROM public.load_ton_keyblock_checkpoint($1)`, network,
	).Scan(&loaded.Network, &workchain, &shard, &seqno, &loaded.Block.RootHash, &loaded.Block.FileHash)
	if errors.Is(err, sql.ErrNoRows) {
		return TrustedCheckpoint{}, ErrCheckpointNotProvisioned
	}
	if err != nil {
		return TrustedCheckpoint{}, fmt.Errorf("load TON checkpoint from PostgreSQL: %w", err)
	}
	if seqno <= 0 || seqno > int64(^uint32(0)) {
		return TrustedCheckpoint{}, ErrInvalidTrustedCheckpoint
	}
	loaded.Block.Workchain = workchain
	loaded.Block.Shard = shard
	loaded.Block.SeqNo = uint32(seqno)
	if err := loaded.Validate(network); err != nil {
		return TrustedCheckpoint{}, err
	}
	return loaded, nil
}

func (s PostgresCheckpointStore) CompareAndSwap(ctx context.Context, expected TrustedCheckpoint, next TrustedCheckpoint) error {
	if s.DB == nil {
		return ErrCheckpointStoreUnavailable
	}
	if err := expected.Validate(expected.Network); err != nil {
		return err
	}
	if err := next.Validate(expected.Network); err != nil {
		return err
	}
	if next.Block.SeqNo <= expected.Block.SeqNo {
		return ErrInvalidKeyBlockLink
	}
	var advanced bool
	err := s.DB.QueryRowContext(ctx,
		`SELECT public.advance_ton_keyblock_checkpoint($1, $2, $3, $4, $5, $6, $7)`,
		expected.Network,
		int64(expected.Block.SeqNo), expected.Block.RootHash, expected.Block.FileHash,
		int64(next.Block.SeqNo), next.Block.RootHash, next.Block.FileHash,
	).Scan(&advanced)
	if err != nil {
		return fmt.Errorf("advance TON checkpoint in PostgreSQL: %w", err)
	}
	if !advanced {
		return ErrCheckpointConflict
	}
	return nil
}
