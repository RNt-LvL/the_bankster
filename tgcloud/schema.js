/**
 * Initial Telegram Serverless database schema for Bankster B2B.
 *
 * This is a staged schema declaration only. The Neon-backed API remains the
 * active source of truth until data export/import, route parity, and rollback
 * checks are complete. Telegram Serverless has no foreign-key enforcement, so
 * every relationship is validated in endpoint code and every tenant query
 * must include organizationId.
 */
import {
  table, text, integer, json, index, uniqueIndex, check, sql
} from "sdk/db";

const createdAt = () => integer("created_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`);
const updatedAt = () => integer("updated_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`);

export const appUsers = table("app_users", {
  id: text("id").primaryKey(),
  authSubject: text("auth_subject").notNull(),
  email: text("email"),
  displayName: text("display_name"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  authSubjectUnique: uniqueIndex("app_users_auth_subject_uq").on(t.authSubject)
}));

export const organizations = table("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerUserId: text("owner_user_id").notNull(),
  updatedByUserId: text("updated_by_user_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  nameLength: check("organizations_name_length", sql`length(trim(${t.name})) between 1 and 160`),
  ownerIdx: index("organizations_owner_idx").on(t.ownerUserId)
}));

export const organizationMemberships = table("organization_memberships", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  userId: text("user_id").notNull(),
  role: text("role").notNull(),
  invitedByUserId: text("invited_by_user_id"),
  joinedAt: integer("joined_at", { mode: "timestamp" }),
  updatedByUserId: text("updated_by_user_id"),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
  deletedByUserId: text("deleted_by_user_id"),
  createdAt: createdAt()
}, (t) => ({
  membershipUnique: uniqueIndex("organization_memberships_org_user_uq").on(t.organizationId, t.userId),
  roleCheck: check("organization_memberships_role_check", sql`${t.role} in ('owner', 'admin', 'accountant', 'viewer')`),
  userIdx: index("organization_memberships_user_idx").on(t.userId)
}));

export const businessCustomers = table("business_customers", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  createdByUserId: text("created_by_user_id").notNull(),
  updatedByUserId: text("updated_by_user_id"),
  deletedAt: integer("deleted_at", { mode: "timestamp" }),
  deletedByUserId: text("deleted_by_user_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  emailUnique: uniqueIndex("business_customers_org_email_uq").on(t.organizationId, sql`lower(${t.email})`),
  nameLength: check("business_customers_name_length", sql`length(trim(${t.name})) between 1 and 200`),
  emailLength: check("business_customers_email_length", sql`length(trim(${t.email})) between 3 and 320`),
  organizationCreatedIdx: index("business_customers_org_created_idx").on(t.organizationId, t.createdAt)
}));

export const businessInvoices = table("business_invoices", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  customerId: text("customer_id").notNull(),
  amount: text("amount").notNull(),
  currency: text("currency").notNull(),
  status: text("status").notNull().default("draft"),
  description: text("description"),
  dueDate: text("due_date"),
  voidedByUserId: text("voided_by_user_id"),
  createdByUserId: text("created_by_user_id").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  currencyCheck: check("business_invoices_currency_check", sql`${t.currency} in ('USDT', 'TON')`),
  statusCheck: check("business_invoices_status_check", sql`${t.status} in ('draft', 'void')`),
  amountCheck: check("business_invoices_amount_check", sql`length(${t.amount}) between 1 and 40`),
  descriptionLength: check("business_invoices_description_length", sql`${t.description} is null or length(${t.description}) <= 2000`),
  organizationCreatedIdx: index("business_invoices_org_created_idx").on(t.organizationId, t.createdAt),
  organizationCustomerIdx: index("business_invoices_org_customer_idx").on(t.organizationId, t.customerId)
}));

export const organizationAuditEvents = table("organization_audit_events", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  actorUserId: text("actor_user_id"),
  eventType: text("event_type").notNull(),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id"),
  metadata: json("metadata").notNull().default({}),
  createdAt: createdAt()
}, (t) => ({
  eventTypeLength: check("organization_audit_event_type_length", sql`length(${t.eventType}) between 1 and 100`),
  subjectTypeLength: check("organization_audit_subject_type_length", sql`length(${t.subjectType}) between 1 and 60`),
  organizationCreatedIdx: index("organization_audit_events_org_created_idx").on(t.organizationId, t.createdAt)
}));

export const organizationInvitations = table("organization_invitations", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  role: text("role").notNull(),
  createdByUserId: text("created_by_user_id").notNull(),
  createdAt: createdAt(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  acceptedAt: integer("accepted_at", { mode: "timestamp" }),
  acceptedByUserId: text("accepted_by_user_id"),
  revokedAt: integer("revoked_at", { mode: "timestamp" }),
  revokedByUserId: text("revoked_by_user_id")
}, (t) => ({
  tokenHashUnique: uniqueIndex("organization_invitations_token_hash_uq").on(t.tokenHash),
  roleCheck: check("organization_invitations_role_check", sql`${t.role} in ('admin', 'accountant', 'viewer')`),
  tokenHashLength: check("organization_invitations_token_hash_length", sql`length(${t.tokenHash}) = 64`),
  organizationCreatedIdx: index("organization_invitations_org_created_idx").on(t.organizationId, t.createdAt)
}));


// Asset custody and ledger tables. Atomic amounts are TEXT so no JS Number
// conversion can round nano/token values. Relationships are checked in code;
// Telegram Serverless SQLite intentionally has no foreign-key enforcement.
export const assetAccounts = table("asset_accounts", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  ownerUserId: text("owner_user_id").notNull(),
  assetCode: text("asset_code").notNull(),
  network: text("network").notNull(),
  accountKind: text("account_kind").notNull(),
  createdAt: createdAt()
}, (t) => ({
  orgOwnerIdx: index("asset_accounts_owner_idx").on(t.organizationId, t.ownerUserId, t.createdAt),
  orgAssetNetworkUnique: uniqueIndex("asset_accounts_org_asset_network_kind_uq").on(t.organizationId, t.ownerUserId, t.assetCode, t.network, t.accountKind),
  assetCheck: check("asset_accounts_asset_check", sql`${t.assetCode} in ('TON', 'USDT')`),
  networkCheck: check("asset_accounts_network_check", sql`${t.network} in ('ton-mainnet', 'ton-testnet')`),
  kindCheck: check("asset_accounts_kind_check", sql`${t.accountKind} in ('available', 'locked_staking', 'pending_deposit', 'platform_suspense')`)
}));

export const assetLedgerTransactions = table("asset_ledger_transactions", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  operationType: text("operation_type").notNull(),
  reference: text("reference"),
  metadata: json("metadata").notNull().default({}),
  createdAt: createdAt()
}, (t) => ({
  idempotencyUnique: uniqueIndex("asset_ledger_transactions_org_idempotency_uq").on(t.organizationId, t.idempotencyKey),
  orgCreatedIdx: index("asset_ledger_transactions_org_created_idx").on(t.organizationId, t.createdAt),
  operationCheck: check("asset_ledger_transactions_operation_check", sql`${t.operationType} in ('deposit_credit', 'withdrawal_debit', 'internal_transfer', 'staking_lock', 'staking_unlock', 'staking_reward', 'reversal')`)
}));

export const assetLedgerEntries = table("asset_ledger_entries", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  transactionId: text("transaction_id").notNull(),
  accountId: text("account_id").notNull(),
  assetCode: text("asset_code").notNull(),
  network: text("network").notNull(),
  direction: text("direction").notNull(),
  amountAtomic: text("amount_atomic").notNull(),
  createdAt: createdAt()
}, (t) => ({
  transactionIdx: index("asset_ledger_entries_transaction_idx").on(t.organizationId, t.transactionId),
  accountIdx: index("asset_ledger_entries_account_idx").on(t.organizationId, t.accountId, t.createdAt),
  directionCheck: check("asset_ledger_entries_direction_check", sql`${t.direction} in ('debit', 'credit')`)
}));

export const assetChainWatchAddresses = table("asset_chain_watch_addresses", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  network: text("network").notNull(),
  address: text("address").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  firstSeenAt: integer("first_seen_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  historyCursorLt: text("history_cursor_lt"),
  historyCursorHash: text("history_cursor_hash"),
  historyCursorUpdatedAt: integer("history_cursor_updated_at", { mode: "timestamp" }),
  historyBackfillComplete: integer("history_backfill_complete", { mode: "boolean" }).notNull().default(false)
}, (t) => ({
  orgNetworkAddressUnique: uniqueIndex("asset_chain_watch_addresses_org_network_address_uq").on(t.organizationId, t.network, t.address),
  idOrgUnique: uniqueIndex("asset_chain_watch_addresses_id_org_uq").on(t.id, t.organizationId),
  cursorPairCheck: check("asset_chain_watch_cursor_pair_check", sql`(${t.historyCursorLt} is null) = (${t.historyCursorHash} is null)`),
  networkCheck: check("asset_chain_watch_network_check", sql`${t.network} = 'ton-testnet'`)
}));

export const assetChainObservations = table("asset_chain_observations", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  watchAddressId: text("watch_address_id").notNull(),
  network: text("network").notNull(),
  transactionHash: text("transaction_hash").notNull(),
  logicalTime: text("logical_time"),
  sourceAddress: text("source_address"),
  destinationAddress: text("destination_address").notNull(),
  amountAtomic: text("amount_atomic").notNull(),
  blockUtime: integer("block_utime"),
  createdAt: createdAt(),
  observedAt: integer("observed_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  finalityStatus: text("finality_status").notNull().default("unverified")
}, (t) => ({
  networkTxUnique: uniqueIndex("asset_chain_observations_org_network_tx_uq").on(t.organizationId, t.network, t.transactionHash),
  orgAddressTimeIdx: index("asset_chain_observations_org_address_time_idx").on(t.organizationId, t.watchAddressId, t.createdAt),
  observedTimeIdx: index("asset_chain_observations_org_address_observed_idx").on(t.organizationId, t.watchAddressId, t.observedAt),
  finalityCheck: check("asset_chain_observations_finality_check", sql`${t.finalityStatus} = 'unverified'`),
  networkCheck: check("asset_chain_observations_network_check", sql`${t.network} = 'ton-testnet'`)
}));

export const assetChainObservationChecks = table("asset_chain_observation_checks", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  observationId: text("observation_id").notNull(),
  provider: text("provider").notNull(),
  checkResult: text("check_result").notNull(),
  createdAt: createdAt(),
  checkedAt: integer("checked_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`)
}, (t) => ({
  observationTimeIdx: index("asset_chain_observation_checks_org_observation_time_idx").on(t.organizationId, t.observationId, t.createdAt),
  checkedTimeIdx: index("asset_chain_observation_checks_org_observation_checked_idx").on(t.organizationId, t.observationId, t.checkedAt),
  providerCheck: check("asset_chain_observation_checks_provider_check", sql`${t.provider} = 'toncenter-v2-testnet'`),
  resultCheck: check("asset_chain_observation_checks_result_check", sql`${t.checkResult} in ('provider_seen', 'provider_not_found', 'provider_unavailable')`)
}));

export const assetChainVerifiedProofs = table("asset_chain_verified_proofs", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  assetCode: text("asset_code").notNull(),
  network: text("network").notNull(),
  transactionHash: text("transaction_hash").notNull(),
  logicalTime: text("logical_time").notNull(),
  destinationAddress: text("destination_address").notNull(),
  amountAtomic: text("amount_atomic").notNull(),
  shardBlockRootHash: text("shard_block_root_hash").notNull(),
  masterchainRootHash: text("masterchain_root_hash").notNull(),
  masterchainSeqno: integer("masterchain_seqno").notNull(),
  proofDigest: text("proof_digest").notNull(),
  verifierVersion: text("verifier_version").notNull(),
  createdAt: createdAt(),
  verifiedAt: integer("verified_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`)
}, (t) => ({
  idOrgUnique: uniqueIndex("asset_chain_verified_proofs_id_org_uq").on(t.id, t.organizationId),
  proofUnique: uniqueIndex("asset_chain_verified_proofs_network_tx_destination_amount_uq").on(t.network, t.transactionHash, t.destinationAddress, t.amountAtomic),
  assetCheck: check("asset_chain_verified_proofs_asset_check", sql`${t.assetCode} = 'TON'`),
  networkCheck: check("asset_chain_verified_proofs_network_check", sql`${t.network} in ('ton-mainnet', 'ton-testnet')`)
}));

export const assetDeposits = table("asset_deposits", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  accountId: text("account_id").notNull(),
  assetCode: text("asset_code").notNull(),
  network: text("network").notNull(),
  depositAddress: text("deposit_address").notNull(),
  transactionHash: text("transaction_hash").notNull(),
  messageIndex: integer("message_index").notNull().default(0),
  amountAtomic: text("amount_atomic").notNull(),
  confirmations: integer("confirmations").notNull().default(0),
  status: text("status").notNull().default("detected"),
  ledgerTransactionId: text("ledger_transaction_id"),
  createdAt: createdAt(),
  observedAt: integer("observed_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`),
  updatedAt: updatedAt(),
  verifiedProofId: text("verified_proof_id")
}, (t) => ({
  networkTxUnique: uniqueIndex("asset_deposits_network_tx_message_uq").on(t.network, t.transactionHash, t.messageIndex),
  accountIdx: index("asset_deposits_account_idx").on(t.organizationId, t.accountId, t.createdAt),
  observedAccountIdx: index("asset_deposits_observed_account_idx").on(t.organizationId, t.accountId, t.observedAt),
  statusCheck: check("asset_deposits_status_check", sql`${t.status} in ('detected', 'confirming', 'confirmed', 'credited', 'rejected')`),
  creditGuard: check("asset_deposits_credit_guard", sql`(${t.status} = 'credited' and ${t.ledgerTransactionId} is not null and ${t.verifiedProofId} is not null) or (${t.status} <> 'credited' and ${t.ledgerTransactionId} is null and ${t.verifiedProofId} is null)`)
}));

export const assetReceiveAddresses = table("asset_receive_addresses", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  accountId: text("account_id").notNull(),
  network: text("network").notNull(),
  address: text("address").notNull(),
  derivationReference: text("derivation_reference"),
  createdAt: createdAt()
}, (t) => ({
  networkAddressUnique: uniqueIndex("asset_receive_addresses_network_address_uq").on(t.network, t.address)
}));

export const assetStakingPositions = table("asset_staking_positions", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  accountId: text("account_id").notNull(),
  assetCode: text("asset_code").notNull(),
  network: text("network").notNull(),
  principalAtomic: text("principal_atomic").notNull(),
  rewardAtomic: text("reward_atomic").notNull().default("0"),
  status: text("status").notNull().default("planned"),
  startsAt: integer("starts_at", { mode: "timestamp" }),
  unbondingEndsAt: integer("unbonding_ends_at", { mode: "timestamp" }),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  accountIdx: index("asset_staking_positions_account_idx").on(t.organizationId, t.accountId, t.createdAt),
  statusCheck: check("asset_staking_positions_status_check", sql`${t.status} in ('planned', 'active', 'unbonding', 'completed', 'cancelled')`)
}));

export const tonKeyblockCheckpoints = table("ton_keyblock_checkpoints", {
  network: text("network").primaryKey(),
  workchain: integer("workchain").notNull().default(-1),
  shard: text("shard").notNull().default("-9223372036854775808"),
  masterchainSeqno: integer("masterchain_seqno").notNull(),
  rootHash: text("root_hash").notNull(),
  fileHash: text("file_hash").notNull(),
  trustSource: text("trust_source").notNull().default("operator_pinned"),
  trustReference: text("trust_reference").notNull().default("init_block"),
  updatedAt: updatedAt()
}, (t) => ({
  seqnoCheck: check("ton_keyblock_checkpoints_seqno_check", sql`${t.masterchainSeqno} > 0`),
  networkCheck: check("ton_keyblock_checkpoints_network_check", sql`${t.network} in ('ton-mainnet', 'ton-testnet')`)
}));


// Idempotent marker for one-time, owner-authorized Neon -> Telegram SQLite imports.
export const banksterMigrationRuns = table("bankster_migration_runs", {
  id: text("id").primaryKey(),
  sourceVersion: integer("source_version").notNull(),
  sourceDigest: text("source_digest").notNull(),
  status: text("status").notNull().default("importing"),
  rowCounts: json("row_counts").notNull().default({}),
  createdAt: createdAt(),
  importedAt: integer("imported_at", { mode: "timestamp" })
});

// Global cutover state. "sqlite_only" is set only by the parity-gated cutover task.
export const banksterRuntimeConfig = table("bankster_runtime_config", {
  configKey: text("config_key").primaryKey(),
  configValue: text("config_value").notNull(),
  updatedAt: updatedAt()
});
