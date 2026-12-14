package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	_ "github.com/lib/pq"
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
	if dsn == "" {
		return errors.New("TON_VERIFIER_DATABASE_URL is required")
	}
	if !strings.HasPrefix(dsn, "postgres://") && !strings.HasPrefix(dsn, "postgresql://") {
		return errors.New("TON_VERIFIER_DATABASE_URL must be a PostgreSQL URL")
	}
	if !strings.Contains(dsn, "sslmode=require") && !strings.Contains(dsn, "sslmode=verify-full") {
		return errors.New("TON_VERIFIER_DATABASE_URL must enable TLS with sslmode=require or sslmode=verify-full")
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
	if err := checkHead(ctx, proofClient); err != nil {
		return err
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

func checkHead(parent context.Context, client *verifier.ProofCheckedLiteClient) error {
	ctx, cancel := context.WithTimeout(parent, 20*time.Second)
	defer cancel()
	head, err := client.CheckCurrentMasterchain(ctx)
	if err != nil {
		return err
	}
	slog.Info("TON masterchain proof verified from stored trust anchor", "network", networkName, "seqno", head.SeqNo)
	return nil
}
