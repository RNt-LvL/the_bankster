import { db } from "sdk";
import { sql } from "sdk/db";

export default async function () {
  const id = "ton_credit_guard_smoke_" + crypto.randomUUID().replace(/-/g, "");
  const ledgerInsertId = id + "_ledger_insert";
  const ledgerUpdateId = id + "_ledger_update";
  const base = {
    id, organization_id: "ton_credit_guard_smoke_org", account_id: "ton_credit_guard_smoke_account",
    asset_code: "TON", network: "ton-testnet", deposit_address: "0:" + "a".repeat(64),
    transaction_hash: "b".repeat(64), message_index: 0, amount_atomic: "1",
    confirmations: 0, status: "detected", ledger_transaction_id: null,
    observed_at: Math.floor(Date.now() / 1000), updated_at: Math.floor(Date.now() / 1000),
    verified_proof_id: null
  };
  const depositParams = Object.fromEntries(Object.entries(base)
    .filter(([key]) => !["status", "ledger_transaction_id", "verified_proof_id"].includes(key))
    .map(([key, value]) => [":" + key, value]));
  const mustReject = async (label, operation) => {
    try { await operation(); }
    catch (error) {
      if (String(error?.message ?? error).includes("TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION")) return;
      throw new Error("TON_CREDIT_GUARD_WRONG_ERROR:" + label + ":" + String(error?.message ?? error));
    }
    throw new Error("TON_CREDIT_GUARD_BYPASS:" + label);
  };
  try {
    await mustReject("credited_insert", () => db.run(
      "INSERT INTO asset_deposits (id, organization_id, account_id, asset_code, network, deposit_address, transaction_hash, message_index, amount_atomic, confirmations, status, ledger_transaction_id, observed_at, updated_at, verified_proof_id) " +
      "VALUES (:id, :organization_id, :account_id, :asset_code, :network, :deposit_address, :transaction_hash, :message_index, :amount_atomic, :confirmations, 'credited', NULL, :observed_at, :updated_at, NULL)",
      depositParams
    ));
    await db.run(
      "INSERT INTO asset_deposits (id, organization_id, account_id, asset_code, network, deposit_address, transaction_hash, message_index, amount_atomic, confirmations, status, ledger_transaction_id, observed_at, updated_at, verified_proof_id) " +
      "VALUES (:id, :organization_id, :account_id, :asset_code, :network, :deposit_address, :transaction_hash, :message_index, :amount_atomic, :confirmations, :status, NULL, :observed_at, :updated_at, NULL)",
      { ...depositParams, ":status": "detected" }
    );
    await mustReject("credited_update", () => db.run(
      "UPDATE asset_deposits SET status='credited' WHERE id=:id",
      { ":id": id }
    ));
    await mustReject("ledger_link_update", () => db.run(
      "UPDATE asset_deposits SET ledger_transaction_id=:ledger WHERE id=:id",
      { ":id": id, ":ledger": "forbidden-ledger-link" }
    ));
    await mustReject("ton_ledger_insert", () => db.run(
      "INSERT INTO asset_ledger_entries (id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic) " +
      "VALUES (:id, :org, :tx, :account, 'TON', 'ton-testnet', 'credit', '1')",
      { ":id": ledgerInsertId, ":org": base.organization_id, ":tx": id + "_tx", ":account": base.account_id }
    ));
    await db.run(
      "INSERT INTO asset_ledger_entries (id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic) " +
      "VALUES (:id, :org, :tx, :account, 'USDT', 'other-network', 'credit', '1')",
      { ":id": ledgerUpdateId, ":org": base.organization_id, ":tx": id + "_tx2", ":account": base.account_id }
    );
    await mustReject("ton_ledger_update", () => db.run(
      "UPDATE asset_ledger_entries SET asset_code='TON', network='ton-testnet' WHERE id=:id",
      { ":id": ledgerUpdateId }
    ));
    return {
      ok: true,
      blocked: ["credited_insert", "credited_update", "ledger_link_update", "ton_ledger_insert", "ton_ledger_update"],
      ledgerCreditEnabled: false
    };
  } finally {
    await db.run(sql`DELETE FROM asset_ledger_entries WHERE id IN (${ledgerInsertId}, ${ledgerUpdateId})`);
    await db.run(sql`DELETE FROM asset_deposits WHERE id = ${id}`);
  }
}
