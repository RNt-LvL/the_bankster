package verifier

import (
 "context"
 "errors"
 "testing"

 "github.com/xssnick/tonutils-go/ton"
 "github.com/xssnick/tonutils-go/tvm/cell"
)

type memoryCheckpointStore struct {
 checkpoint TrustedCheckpoint
 conflict bool
 writes int
}

func (s *memoryCheckpointStore) Load(_ context.Context, network string) (TrustedCheckpoint, error) {
 if s.checkpoint.Network != network { return TrustedCheckpoint{}, ErrUntrustedNetwork }
 return TrustedCheckpoint{Network:s.checkpoint.Network, Block:cloneBlockID(s.checkpoint.Block)}, nil
}

func (s *memoryCheckpointStore) CompareAndSwap(_ context.Context, expected, next TrustedCheckpoint) error {
 if s.conflict || expected.Network != s.checkpoint.Network || !sameBlockID(&expected.Block, s.checkpoint.Block) {
  return ErrCheckpointConflict
 }
 s.checkpoint = TrustedCheckpoint{Network:next.Network, Block:cloneBlockID(next.Block)}
 s.writes++
 return nil
}

func testBlock(seq uint32, marker byte) *ton.BlockIDExt {
 root, file := make([]byte, 32), make([]byte, 32)
 root[0], file[0] = marker, marker+1
 return &ton.BlockIDExt{Workchain:-1, Shard:-9223372036854775808, SeqNo:seq, RootHash:root, FileHash:file}
}

func TestAdvanceKeyBlockCheckpointPersistsOnlyFullyVerifiedBatch(t *testing.T) {
 store := &memoryCheckpointStore{checkpoint:TrustedCheckpoint{Network:"ton-testnet", Block:*testBlock(100, 1)}}
 links := []KeyBlockLink{
  {Source:testBlock(100,1), Target:testBlock(120,2)},
  {Source:testBlock(120,2), Target:testBlock(140,3)},
 }
 verify := func(source, target *ton.BlockIDExt, _ *cell.Cell, _ *cell.Cell, _ any) error {
  if target.SeqNo <= source.SeqNo { return ErrInvalidKeyBlockLink }
  return nil
 }
 got, err := advanceKeyBlockCheckpoint(context.Background(), store, "ton-testnet", links, verify)
 if err != nil { t.Fatalf("valid ordered batch rejected: %v", err) }
 if got.Block.SeqNo != 140 || store.writes != 1 || store.checkpoint.Block.SeqNo != 140 {
  t.Fatalf("final checkpoint not persisted atomically: got=%d writes=%d stored=%d", got.Block.SeqNo, store.writes, store.checkpoint.Block.SeqNo)
 }
}

func TestAdvanceKeyBlockCheckpointRejectsDiscontinuityWithoutWrite(t *testing.T) {
 store := &memoryCheckpointStore{checkpoint:TrustedCheckpoint{Network:"ton-testnet", Block:*testBlock(100, 1)}}
 links := []KeyBlockLink{
  {Source:testBlock(100,1), Target:testBlock(120,2)},
  {Source:testBlock(121,2), Target:testBlock(140,3)},
 }
 verify := func(source, target *ton.BlockIDExt, _ *cell.Cell, _ *cell.Cell, _ any) error { return nil }
 _, err := advanceKeyBlockCheckpoint(context.Background(), store, "ton-testnet", links, verify)
 if !errors.Is(err, ErrKeyBlockChainDiscontinuity) { t.Fatalf("expected discontinuity error, got %v", err) }
 if store.writes != 0 || store.checkpoint.Block.SeqNo != 100 { t.Fatal("checkpoint changed after discontinuous batch") }
}

func TestAdvanceKeyBlockCheckpointDoesNotPersistWhenVerifierRejects(t *testing.T) {
 store := &memoryCheckpointStore{checkpoint:TrustedCheckpoint{Network:"ton-testnet", Block:*testBlock(100, 1)}}
 links := []KeyBlockLink{{Source:testBlock(100,1), Target:testBlock(120,2)}}
 verify := func(source, target *ton.BlockIDExt, _ *cell.Cell, _ *cell.Cell, _ any) error { return ErrInvalidKeyBlockLink }
 _, err := advanceKeyBlockCheckpoint(context.Background(), store, "ton-testnet", links, verify)
 if !errors.Is(err, ErrInvalidKeyBlockLink) { t.Fatalf("expected verifier error, got %v", err) }
 if store.writes != 0 || store.checkpoint.Block.SeqNo != 100 { t.Fatal("checkpoint changed after rejected proof") }
}

func TestAdvanceKeyBlockCheckpointRejectsConcurrentCheckpointChange(t *testing.T) {
 store := &memoryCheckpointStore{checkpoint:TrustedCheckpoint{Network:"ton-testnet", Block:*testBlock(100, 1)}, conflict:true}
 links := []KeyBlockLink{{Source:testBlock(100,1), Target:testBlock(120,2)}}
 verify := func(source, target *ton.BlockIDExt, _ *cell.Cell, _ *cell.Cell, _ any) error { return nil }
 _, err := advanceKeyBlockCheckpoint(context.Background(), store, "ton-testnet", links, verify)
 if !errors.Is(err, ErrCheckpointConflict) { t.Fatalf("expected CAS conflict, got %v", err) }
 if store.writes != 0 { t.Fatal("checkpoint write occurred after CAS conflict") }
}
