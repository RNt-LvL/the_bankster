package verifier

import (
 "crypto/ed25519"
 "crypto/sha256"
 "encoding/base64"
 "encoding/hex"
 "errors"
 "fmt"
 "net/url"
 "strings"
 "time"
)

var (
 ErrInvalidCheckpointApproval = errors.New("invalid TON checkpoint approval bundle")
 ErrCheckpointApprovalQuorum = errors.New("TON checkpoint requires two distinct trusted reviewer approvals")
)
const checkpointApprovalDomain = "THE_BANKSTER_TON_CHECKPOINT_APPROVAL_V1"

type CheckpointApprovalBundle struct {
 Version int "json:\"version\""
 Network string "json:\"network\""
 Workchain int32 "json:\"workchain\""
 Shard int64 "json:\"shard\""
 Seqno uint32 "json:\"seqno\""
 RootHashHex string "json:\"root_hash_hex\""
 FileHashHex string "json:\"file_hash_hex\""
 Evidence CheckpointEvidence "json:\"evidence\""
 Approvals []CheckpointReviewerApproval "json:\"approvals\""
}
type CheckpointEvidence struct {
 SourceURI string "json:\"source_uri\""
 SHA256Hex string "json:\"sha256_hex\""
 ObservedAt string "json:\"observed_at\""
 AuthenticationMethod string "json:\"authentication_method\""
 IndependenceStatement string "json:\"independence_statement\""
}
type CheckpointReviewerApproval struct {
 ReviewerID string "json:\"reviewer_id\""
 SignatureBase64 string "json:\"signature_base64\""
}

// CheckpointApprovalPayload returns deterministic bytes signed by each reviewer.
func CheckpointApprovalPayload(b CheckpointApprovalBundle) ([]byte,error) {
 if b.Version!=1 || strings.TrimSpace(b.Network)=="" || b.Seqno==0 || len(b.RootHashHex)!=64 || len(b.FileHashHex)!=64 { return nil,ErrInvalidCheckpointApproval }
 root,e:=hex.DecodeString(b.RootHashHex); if e!=nil || len(root)!=32 { return nil,ErrInvalidCheckpointApproval }
 file,e:=hex.DecodeString(b.FileHashHex); if e!=nil || len(file)!=32 { return nil,ErrInvalidCheckpointApproval }
 eh,e:=hex.DecodeString(b.Evidence.SHA256Hex); if e!=nil || len(eh)!=sha256.Size { return nil,ErrInvalidCheckpointApproval }
 if _,e=time.Parse(time.RFC3339,b.Evidence.ObservedAt); e!=nil { return nil,ErrInvalidCheckpointApproval }
 u,e:=url.ParseRequestURI(b.Evidence.SourceURI); if e!=nil || u.Scheme!="https" || u.Host=="" || u.User!=nil { return nil,ErrInvalidCheckpointApproval }
 if strings.TrimSpace(b.Evidence.AuthenticationMethod)=="" || strings.TrimSpace(b.Evidence.IndependenceStatement)=="" { return nil,ErrInvalidCheckpointApproval }
 return []byte(fmt.Sprintf("%s\nversion=%d\nnetwork=%s\nworkchain=%d\nshard=%d\nseqno=%d\nroot_hash=%s\nfile_hash=%s\nevidence_sha256=%s\nsource_uri=%s\nobserved_at=%s\nauthentication_method=%s\nindependence_statement=%s\n",
 checkpointApprovalDomain,b.Version,b.Network,b.Workchain,b.Shard,b.Seqno,hex.EncodeToString(root),hex.EncodeToString(file),hex.EncodeToString(eh),b.Evidence.SourceURI,b.Evidence.ObservedAt,b.Evidence.AuthenticationMethod,b.Evidence.IndependenceStatement)),nil
}

// ValidateCheckpointApprovalBundle requires exactly two signatures from distinct
// identities and distinct deployment-pinned Ed25519 keys. The keyring must be
// provisioned out-of-band; keys carried in the approval document are not trusted.
func ValidateCheckpointApprovalBundle(b CheckpointApprovalBundle, checkpoint TrustedCheckpoint, expectedNetwork string, trustedReviewers map[string]ed25519.PublicKey) error {
 if err:=checkpoint.Validate(expectedNetwork); err!=nil { return err }
 if b.Network!=expectedNetwork || b.Workchain!=checkpoint.Block.Workchain || b.Shard!=checkpoint.Block.Shard ||
 b.Seqno!=checkpoint.Block.SeqNo || !strings.EqualFold(b.RootHashHex,hex.EncodeToString(checkpoint.Block.RootHash)) ||
 !strings.EqualFold(b.FileHashHex,hex.EncodeToString(checkpoint.Block.FileHash)) { return ErrInvalidCheckpointApproval }
 if len(b.Approvals)!=2 || len(trustedReviewers)!=2 { return ErrCheckpointApprovalQuorum }
 payload,err:=CheckpointApprovalPayload(b); if err!=nil { return err }
 ids:=map[string]bool{}; keys:=map[string]bool{}
 for _,a:=range b.Approvals {
  id:=strings.TrimSpace(a.ReviewerID); pub,ok:=trustedReviewers[id]
  if !ok || ids[id] || len(pub)!=ed25519.PublicKeySize { return ErrCheckpointApprovalQuorum }
  fingerprint:=string(pub); if keys[fingerprint] { return ErrCheckpointApprovalQuorum }
  sig,e:=base64.StdEncoding.DecodeString(a.SignatureBase64)
  if e!=nil || len(sig)!=ed25519.SignatureSize || !ed25519.Verify(pub,payload,sig) { return fmt.Errorf("%w: invalid signature for reviewer %q",ErrInvalidCheckpointApproval,id) }
  ids[id]=true; keys[fingerprint]=true
 }
 if len(ids)!=2 || len(keys)!=2 { return ErrCheckpointApprovalQuorum }
 return nil
}

func hasNonZeroByte(value []byte) bool {
	for _, b := range value { if b != 0 { return true } }
	return false
}
