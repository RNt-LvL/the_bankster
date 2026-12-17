package verifier

import (
 "crypto/ed25519"
 "crypto/sha256"
 "encoding/base64"
 "encoding/hex"
 "errors"
 "testing"
)

func approvalFixture(t *testing.T)(CheckpointApprovalBundle,TrustedCheckpoint,map[string]ed25519.PublicKey) {
 t.Helper()
 s1:=sha256.Sum256([]byte("reviewer-one-test-seed")); s2:=sha256.Sum256([]byte("reviewer-two-test-seed"))
 p1:=ed25519.NewKeyFromSeed(s1[:]); p2:=ed25519.NewKeyFromSeed(s2[:])
 cp:=validCheckpoint(); cp.Block.SeqNo=58834988
 for i:=range cp.Block.RootHash { cp.Block.RootHash[i]=0x11; cp.Block.FileHash[i]=0x22 }
 b:=CheckpointApprovalBundle{Version:1,Network:tonTestnetNetwork,Workchain:-1,Shard:-9223372036854775808,Seqno:cp.Block.SeqNo,
 RootHashHex:hex.EncodeToString(cp.Block.RootHash),FileHashHex:hex.EncodeToString(cp.Block.FileHash),
 Evidence:CheckpointEvidence{SourceURI:"https://evidence.example/ton-testnet-zero-state",SHA256Hex:hex.EncodeToString(append([]byte{1},make([]byte,31)...)),ObservedAt:"2026-12-17T10:00:00Z",AuthenticationMethod:"independently authenticated signed artifact",IndependenceStatement:"reviewers used separate trust paths"}}
 payload,e:=CheckpointApprovalPayload(b); if e!=nil { t.Fatal(e) }
 b.Approvals=[]CheckpointReviewerApproval{{ReviewerID:"reviewer-one",SignatureBase64:base64.StdEncoding.EncodeToString(ed25519.Sign(p1,payload))},{ReviewerID:"reviewer-two",SignatureBase64:base64.StdEncoding.EncodeToString(ed25519.Sign(p2,payload))}}
 return b,cp,map[string]ed25519.PublicKey{"reviewer-one":p1.Public().(ed25519.PublicKey),"reviewer-two":p2.Public().(ed25519.PublicKey)}
}
func TestValidateCheckpointApprovalBundleAcceptsTwoDistinctPinnedReviewers(t *testing.T){b,cp,k:=approvalFixture(t);if e:=ValidateCheckpointApprovalBundle(b,cp,tonTestnetNetwork,k);e!=nil{t.Fatal(e)}}
func TestValidateCheckpointApprovalBundleRejectsDuplicateReviewer(t *testing.T){b,cp,k:=approvalFixture(t);b.Approvals[1]=b.Approvals[0];if e:=ValidateCheckpointApprovalBundle(b,cp,tonTestnetNetwork,k);!errors.Is(e,ErrCheckpointApprovalQuorum){t.Fatalf("got %v",e)}}
func TestValidateCheckpointApprovalBundleRejectsCheckpointMutation(t *testing.T){b,cp,k:=approvalFixture(t);cp.Block.RootHash[0]^=0xff;if e:=ValidateCheckpointApprovalBundle(b,cp,tonTestnetNetwork,k);!errors.Is(e,ErrInvalidCheckpointApproval){t.Fatalf("got %v",e)}}
func TestValidateCheckpointApprovalBundleRejectsTamperedEvidence(t *testing.T){b,cp,k:=approvalFixture(t);b.Evidence.IndependenceStatement+=" changed";if e:=ValidateCheckpointApprovalBundle(b,cp,tonTestnetNetwork,k);!errors.Is(e,ErrInvalidCheckpointApproval){t.Fatalf("got %v",e)}}
func TestValidateCheckpointApprovalBundleRejectsOneReviewer(t *testing.T){b,cp,k:=approvalFixture(t);b.Approvals=b.Approvals[:1];if e:=ValidateCheckpointApprovalBundle(b,cp,tonTestnetNetwork,k);!errors.Is(e,ErrCheckpointApprovalQuorum){t.Fatalf("got %v",e)}}
