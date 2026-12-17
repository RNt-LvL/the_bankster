package main

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"strconv"
	"time"

	_ "github.com/lib/pq"
	"github.com/xssnick/tonutils-go/address"
	"github.com/xssnick/tonutils-go/liteclient"

	verifier "github.com/RNt-LvL/the_bankster/services/ton-proof-verifier"
)

const (
	networkName = "ton-testnet"
	globalConfigURL = "https://ton.org/testnet-global.config.json"
	pollInterval = 30 * time.Second
)

func main() {
	if err := run(); err != nil {
		slog.Error("TON checkpoint monitor stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	if configured := strings.TrimSpace(os.Getenv("TON_VERIFIER_NETWORK")); configured != "" && configured != networkName {
		return fmt.Errorf("TON_VERIFIER_NETWORK must be %q; mainnet is not enabled by this worker", networkName)
	}
	dsn := strings.TrimSpace(os.Getenv("TON_VERIFIER_DATABASE_URL"))
	if err := validateDatabaseURL(dsn); err != nil {
		return fmt.Errorf("invalid TON_VERIFIER_DATABASE_URL: %w", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	db, err := sql.Open("postgres", dsn)
	if err != nil {
		return fmt.Errorf("open verifier database: %w", err)
	}
	defer db.Close()
	db.SetMaxOpenConns(2)
	db.SetMaxIdleConns(1)
	db.SetConnMaxLifetime(5 * time.Minute)

	pingCtx, cancelPing := context.WithTimeout(ctx, 15*time.Second)
	err = db.PingContext(pingCtx)
	cancelPing()
	if err != nil {
		return fmt.Errorf("connect verifier database: %w", err)
	}

	configCtx, cancelConfig := context.WithTimeout(ctx, 30*time.Second)
	config, err := liteclient.GetConfigFromUrl(configCtx, globalConfigURL)
	cancelConfig()
	if err != nil {
		return fmt.Errorf("load official TON testnet global config: %w", err)
	}

	store := verifier.PostgresCheckpointStore{DB: db}
	checkpoint, err := store.Load(ctx, networkName)
	if err != nil {
		return fmt.Errorf("load operator-provisioned testnet checkpoint (worker will not seed one): %w", err)
	}
	if err := verifier.ValidateCheckpointAgainstGlobalConfig(checkpoint, networkName, config); err != nil {
		return fmt.Errorf("compare database checkpoint with official validator.init_block: %w", err)
	}

	if err := validateCheckpointApprovals(checkpoint); err != nil {
		return fmt.Errorf("checkpoint dual-review approval gate: %w", err)
	}

	pool := liteclient.NewConnectionPool()
	defer pool.Stop()
	connectCtx, cancelConnect := context.WithTimeout(ctx, 30*time.Second)
	err = pool.AddConnectionsFromConfig(connectCtx, config)
	cancelConnect()
	if err != nil {
		return fmt.Errorf("connect to official TON testnet liteservers: %w", err)
	}

	proofClient, err := verifier.NewProofCheckedLiteClient(pool, checkpoint)
	if err != nil {
		return fmt.Errorf("construct proof-checked testnet client: %w", err)
	}
	if strings.EqualFold(strings.TrimSpace(os.Getenv("TON_VERIFY_ONCE")), "true") {
		// VerifyIncomingTONDeposit performs its own authenticated masterchain
		// check; do not verify the full chain twice in one dispatch.
		return verifyOneCandidate(ctx, proofClient)
	}
	if err := checkHead(ctx, proofClient); err != nil {
		return err
	}
	if strings.EqualFold(strings.TrimSpace(os.Getenv("TON_MONITOR_ONCE")), "true") {
		slog.Info("single proof-checked masterchain poll completed; no deposits credited", "network", networkName)
		return nil
	}
	slog.Info("TON checkpoint monitor started; deposit crediting is disabled", "network", networkName, "poll_interval", pollInterval)

	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-ticker.C:
			if err := checkHead(ctx, proofClient); err != nil {
				slog.Error("proof-checked masterchain poll failed; no state was advanced", "error", err)
			}
		}
	}
}

func validateDatabaseURL(dsn string) error {
	if strings.TrimSpace(dsn) == "" {
		return errors.New("value is required")
	}
	parsed, err := url.Parse(dsn)
	if err != nil {
		return fmt.Errorf("parse PostgreSQL URL: %w", err)
	}
	if parsed.Scheme != "postgres" && parsed.Scheme != "postgresql" {
		return errors.New("must use postgres:// or postgresql://")
	}
	if parsed.Hostname() == "" {
		return errors.New("must include a database host")
	}
	query, err := url.ParseQuery(parsed.RawQuery)
	if err != nil {
		return fmt.Errorf("parse PostgreSQL URL query: %w", err)
	}
	modes := query["sslmode"]
	if len(modes) != 1 || (modes[0] != "require" && modes[0] != "verify-full") {
		return errors.New("must set exactly one sslmode=require or sslmode=verify-full query parameter")
	}
	return nil
}

func checkHead(parent context.Context, client *verifier.ProofCheckedLiteClient) error {
	ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
	defer cancel()
	head, err := client.CheckCurrentMasterchain(ctx)
	if err != nil {
		return err
	}
	slog.Info("TON masterchain proof verified from stored trust anchor", "network", networkName, "seqno", head.SeqNo)
	return nil
}

func verifyOneCandidate(parent context.Context, client *verifier.ProofCheckedLiteClient) error {
	get := func(key string) (string, error) {
		value := strings.TrimSpace(os.Getenv(key))
		if value == "" {
			return "", fmt.Errorf("%s is required when TON_VERIFY_ONCE=true", key)
		}
		return value, nil
	}
	addressText, err := get("TON_VERIFY_DESTINATION")
	if err != nil { return err }
	destination, err := address.ParseAddr(addressText)
	if err != nil { return fmt.Errorf("parse TON_VERIFY_DESTINATION: %w", err) }
	hashText, err := get("TON_VERIFY_TX_HASH")
	if err != nil { return err }
	txHash, err := hex.DecodeString(strings.TrimPrefix(hashText, "0x"))
	if err != nil || len(txHash) != 32 {
		return errors.New("TON_VERIFY_TX_HASH must be exactly 64 hexadecimal characters")
	}
	ltText, err := get("TON_VERIFY_TX_LT")
	if err != nil { return err }
	logicalTime, err := strconv.ParseUint(ltText, 10, 64)
	if err != nil || logicalTime == 0 { return errors.New("TON_VERIFY_TX_LT must be a positive uint64") }
	minimumText, err := get("TON_VERIFY_MIN_NANO")
	if err != nil { return err }
	minimumAmount, ok := new(big.Int).SetString(minimumText, 10)
	if !ok || minimumAmount.Sign() <= 0 {
		return errors.New("TON_VERIFY_MIN_NANO must be a positive integer in nanotons")
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Minute)
	defer cancel()
	observation, err := client.VerifyIncomingTONDeposit(ctx, destination, txHash, logicalTime, minimumAmount)
	if err != nil { return fmt.Errorf("proof-checked testnet deposit candidate rejected or inconclusive: %w", err) }
	slog.Info("TON testnet deposit candidate cryptographically observed; NOT credited",
		"network", observation.Network,
		"destination", observation.Destination,
		"transaction_hash", hex.EncodeToString(observation.TransactionHash),
		"logical_time", observation.LogicalTime,
		"amount_nano", observation.AmountAtomic.String(),
		"masterchain_seqno", observation.MasterchainSeqno,
		"verification_method", observation.VerificationMethod,
		"ledger_credited", false,
	)
	return nil
}

func validateCheckpointApprovals(checkpoint verifier.TrustedCheckpoint) error {
	path := strings.TrimSpace(os.Getenv("TON_CHECKPOINT_APPROVAL_BUNDLE_PATH"))
	if path == "" {
		return errors.New("TON_CHECKPOINT_APPROVAL_BUNDLE_PATH is required; checkpoint approvals are fail-closed")
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		return fmt.Errorf("read signed checkpoint approval bundle: %w", err)
	}
	var bundle verifier.CheckpointApprovalBundle
	if err := json.Unmarshal(contents, &bundle); err != nil {
		return fmt.Errorf("decode signed checkpoint approval bundle: %w", err)
	}
	readKey := func(idEnv, keyEnv string) (string, ed25519.PublicKey, error) {
		id := strings.TrimSpace(os.Getenv(idEnv))
		encoded := strings.TrimSpace(os.Getenv(keyEnv))
		if id == "" || encoded == "" {
			return "", nil, fmt.Errorf("%s and %s are required", idEnv, keyEnv)
		}
		decoded, err := hex.DecodeString(encoded)
		if err != nil || len(decoded) != ed25519.PublicKeySize {
			return "", nil, fmt.Errorf("%s must be a 32-byte Ed25519 public key in hex", keyEnv)
		}
		return id, ed25519.PublicKey(decoded), nil
	}
	id1, key1, err := readKey("TON_CHECKPOINT_REVIEWER_ONE_ID", "TON_CHECKPOINT_REVIEWER_ONE_PUBKEY_HEX")
	if err != nil { return err }
	id2, key2, err := readKey("TON_CHECKPOINT_REVIEWER_TWO_ID", "TON_CHECKPOINT_REVIEWER_TWO_PUBKEY_HEX")
	if err != nil { return err }
	if id1 == id2 || string(key1) == string(key2) {
		return errors.New("checkpoint reviewers must have distinct identities and public keys")
	}
	trusted := map[string]ed25519.PublicKey{id1:key1, id2:key2}
	return verifier.ValidateCheckpointApprovalBundle(bundle, checkpoint, networkName, trusted)
}
