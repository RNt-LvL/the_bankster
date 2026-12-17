package main

import (
 "crypto/ed25519"
 "encoding/base64"
 "encoding/hex"
 "encoding/json"
 "errors"
 "flag"
 "fmt"
 "os"
 "strings"

 verifier "github.com/RNt-LvL/the_bankster/services/ton-proof-verifier"
)

func main() {
 in:=flag.String("bundle","","unsigned checkpoint approval JSON")
 out:=flag.String("out","","output signed bundle JSON")
 reviewer:=flag.String("reviewer-id","","reviewer identity pinned in deployment policy")
 expectedPub:=flag.String("expected-public-key-hex","","reviewer public key pinned in deployment policy")
 keyFile:=flag.String("private-key-file","","path to offline Ed25519 private key file (64-byte hex)")
 flag.Parse()
 if *in=="" || *out=="" || *reviewer=="" || *keyFile=="" || *expectedPub=="" { fatal(errors.New("all flags are required")) }
 raw,err:=os.ReadFile(*in); if err!=nil { fatal(err) }
 var bundle verifier.CheckpointApprovalBundle
 if err=json.Unmarshal(raw,&bundle); err!=nil { fatal(err) }
 keyText,err:=os.ReadFile(*keyFile); if err!=nil { fatal(err) }
 keyBytes,err:=hex.DecodeString(strings.TrimSpace(string(keyText)))
 if err!=nil || len(keyBytes)!=ed25519.PrivateKeySize { fatal(errors.New("private key file must contain exactly 64 bytes encoded as hex")) }
 expected,err:=hex.DecodeString(strings.TrimSpace(*expectedPub))
 if err!=nil || len(expected)!=ed25519.PublicKeySize || !ed25519.PublicKey(keyBytes[32:]).Equal(ed25519.PublicKey(expected)) { fatal(errors.New("private key does not match the independently pinned reviewer public key")) }
 if len(bundle.Approvals)>=2 { fatal(errors.New("bundle already has two approvals")) }
 for _,a:=range bundle.Approvals { if a.ReviewerID==*reviewer { fatal(errors.New("reviewer has already approved this bundle")) } }
 payload,err:=verifier.CheckpointApprovalPayload(bundle); if err!=nil { fatal(err) }
 sig:=ed25519.Sign(ed25519.PrivateKey(keyBytes),payload)
 bundle.Approvals=append(bundle.Approvals,verifier.CheckpointReviewerApproval{ReviewerID:*reviewer,SignatureBase64:base64.StdEncoding.EncodeToString(sig)})
 output,err:=json.MarshalIndent(bundle,"","  "); if err!=nil { fatal(err) }
 output=append(output,'\n')
 if err=os.WriteFile(*out,output,0600); err!=nil { fatal(err) }
 fmt.Printf("Wrote one approval for reviewer %s to %s. Verify public-key pinning and second independent signature before use.\n",*reviewer,*out)
}
func fatal(err error) { fmt.Fprintln(os.Stderr,err); os.Exit(1) }
