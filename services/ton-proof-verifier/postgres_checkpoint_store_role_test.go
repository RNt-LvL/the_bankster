package verifier

import (
	"bytes"
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/xssnick/tonutils-go/ton"
)

type checkpointRoleTestState struct {
	mu      sync.Mutex
	queries []string
}

func (s *checkpointRoleTestState) add(query string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.queries = append(s.queries, query)
}

func (s *checkpointRoleTestState) has(query string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, got := range s.queries {
		if got == query {
			return true
		}
	}
	return false
}

type checkpointRoleTestDriver struct{ state *checkpointRoleTestState }
type checkpointRoleTestConn struct{ state *checkpointRoleTestState }
type checkpointRoleTestTx struct{}
type checkpointRoleTestRows struct {
	columns []string
	values  []driver.Value
	read    bool
}

var checkpointRoleTestDriverID uint64

func (d checkpointRoleTestDriver) Open(string) (driver.Conn, error) {
	return &checkpointRoleTestConn{state: d.state}, nil
}

func (c *checkpointRoleTestConn) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("prepared statements are not used in checkpoint role tests")
}
func (c *checkpointRoleTestConn) Close() error { return nil }
func (c *checkpointRoleTestConn) Begin() (driver.Tx, error) {
	return checkpointRoleTestTx{}, nil
}
func (c *checkpointRoleTestConn) BeginTx(context.Context, driver.TxOptions) (driver.Tx, error) {
	return checkpointRoleTestTx{}, nil
}
func (checkpointRoleTestTx) Commit() error   { return nil }
func (checkpointRoleTestTx) Rollback() error { return nil }

func (c *checkpointRoleTestConn) ExecContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Result, error) {
	c.state.add(query)
	return driver.RowsAffected(1), nil
}

func (c *checkpointRoleTestConn) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	c.state.add(query)
	switch {
	case strings.Contains(query, "load_ton_keyblock_checkpoint"):
		return &checkpointRoleTestRows{
			columns: []string{"network", "workchain", "shard", "masterchain_seqno", "root_hash", "file_hash"},
			values: []driver.Value{
				"ton-testnet",
				int64(-1),
				int64(-9223372036854775808),
				int64(100),
				bytes.Repeat([]byte{0x11}, 32),
				bytes.Repeat([]byte{0x22}, 32),
			},
		}, nil
	case strings.Contains(query, "advance_ton_keyblock_checkpoint"):
		return &checkpointRoleTestRows{
			columns: []string{"advance_ton_keyblock_checkpoint"},
			values:  []driver.Value{true},
		}, nil
	default:
		return nil, fmt.Errorf("unexpected checkpoint store query: %s", query)
	}
}

func (r *checkpointRoleTestRows) Columns() []string { return r.columns }
func (r *checkpointRoleTestRows) Close() error      { return nil }
func (r *checkpointRoleTestRows) Next(dest []driver.Value) error {
	if r.read {
		return io.EOF
	}
	r.read = true
	copy(dest, r.values)
	return nil
}

func openCheckpointRoleTestDB(t *testing.T, state *checkpointRoleTestState) *sql.DB {
	t.Helper()
	name := fmt.Sprintf("bankster-checkpoint-role-test-%d", atomic.AddUint64(&checkpointRoleTestDriverID, 1))
	sql.Register(name, checkpointRoleTestDriver{state: state})
	db, err := sql.Open(name, "")
	if err != nil {
		t.Fatalf("open checkpoint role test DB: %v", err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func TestPostgresCheckpointStoreUsesSeparateReaderAndAdvancerRoles(t *testing.T) {
	state := &checkpointRoleTestState{}
	store := PostgresCheckpointStore{DB: openCheckpointRoleTestDB(t, state)}

	loaded, err := store.Load(context.Background(), tonTestnetNetwork)
	if err != nil {
		t.Fatalf("load checkpoint: %v", err)
	}
	if loaded.Block.SeqNo != 100 || !state.has("SET LOCAL ROLE bankster_ton_checkpoint_reader") {
		t.Fatalf("Load must use the read-only checkpoint role; loaded=%+v queries=%v", loaded, state.queries)
	}

	next := TrustedCheckpoint{
		Network: tonTestnetNetwork,
		Block: ton.BlockIDExt{
			Workchain: -1,
			Shard:     -9223372036854775808,
			SeqNo:     101,
			RootHash:  bytes.Repeat([]byte{0x33}, 32),
			FileHash:  bytes.Repeat([]byte{0x44}, 32),
		},
	}
	if err := store.CompareAndSwap(context.Background(), loaded, next); err != nil {
		t.Fatalf("advance checkpoint: %v", err)
	}
	if !state.has("SET LOCAL ROLE bankster_ton_checkpoint_advancer") {
		t.Fatalf("CompareAndSwap must use the separate checkpoint advancer role; queries=%v", state.queries)
	}
	if state.has("SET LOCAL ROLE bankster_ton_verifier") {
		t.Fatalf("legacy combined verifier role must not be used; queries=%v", state.queries)
	}
}
