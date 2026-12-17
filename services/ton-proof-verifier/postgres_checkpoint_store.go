package verifier

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

)

var ErrCheckpointNotProvisioned = errors.New("operator-pinned TON checkpoint is not provisioned")

// PostgresCheckpointStore uses narrowly scoped SECURITY DEFINER functions.
// Read-only monitor credentials must be members of bankster_ton_checkpoint_reader.
// CompareAndSwap requires a separately provisioned advancer credential; the
// normal monitor login must never inherit bankster_ton_checkpoint_advancer.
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
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return TrustedCheckpoint{}, fmt.Errorf("begin TON checkpoint read: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SET LOCAL ROLE bankster_ton_checkpoint_reader"); err != nil {
		return TrustedCheckpoint{}, fmt.Errorf("assume TON checkpoint reader role: %w", err)
	}
	err = tx.QueryRowContext(ctx,
		`SELECT network, workchain, shard, masterchain_seqno, root_hash, file_hash
		   FROM public.load_ton_keyblock_checkpoint($1)`, network,
	).Scan(&loaded.Network, &workchain, &shard, &seqno, &loaded.Block.RootHash, &loaded.Block.FileHash)
	if errors.Is(err, sql.ErrNoRows) {
		return TrustedCheckpoint{}, ErrCheckpointNotProvisioned
	}
	if err != nil {
		return TrustedCheckpoint{}, fmt.Errorf("load TON checkpoint from PostgreSQL: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return TrustedCheckpoint{}, fmt.Errorf("commit TON checkpoint read: %w", err)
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
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin TON checkpoint advance: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SET LOCAL ROLE bankster_ton_checkpoint_advancer"); err != nil {
		return fmt.Errorf("assume TON checkpoint advancer role: %w", err)
	}
	var advanced bool
	err = tx.QueryRowContext(ctx,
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
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit TON checkpoint advance: %w", err)
	}
	return nil
}
