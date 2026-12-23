import { db } from "sdk";
import { sql } from "sdk/db";

export default async function () {
  const id = "ton_credit_guard_smoke_" + crypto.randomUUID().replace(/-/g, "");
  const ledgerInsertId = id + "_ledger_insert";
  const ledgerUpdateId = id + "_ledger_update";
  const organizationId = "ton_credit_guard_smoke_org";
  const accountId = "ton_credit_guard_smoke_account";
  const now = Math.floor(Date.now() / 1000);
  const mustReject = async (label, operation) => {
    try { await operation(); }
    catch (error) {
      if (String(error?.message ?? error).includes("TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION")) return;
      throw new Error("TON_CREDIT_GUARD_WRONG_ERROR:" + label + ":" + String(error?.message ?? error));
    }
    throw new Error("TON_CREDIT_GUARD_BYPASS:" + label);
  };
  try {
    await mustReject("credited_insert", () => db.run(sql`
      INSERT INTO asset_deposits
        (id, organization_id, account_id, asset_code, network, deposit_address,
         transaction_hash, message_index, amount_atomic, confirmations, status,
         ledger_transaction_id, observed_at, updated_at, verified_proof_id)
      VALUES
        (${id}, ${organizationId}, ${accountId}, 'TON', 'ton-testnet', ${"0:" + "a".repeat(64)},
         ${"b".repeat(64)}, 0, '1', 0, 'credited', NULL, ${now}, ${now}, NULL)
    `));
    await db.run(sql`
      INSERT INTO asset_deposits
        (id, organization_id, account_id, asset_code, network, deposit_address,
         transaction_hash, message_index, amount_atomic, confirmations, status,
         ledger_transaction_id, observed_at, updated_at, verified_proof_id)
      VALUES
        (${id}, ${organizationId}, ${accountId}, 'TON', 'ton-testnet', ${"0:" + "a".repeat(64)},
         ${"b".repeat(64)}, 0, '1', 0, 'detected', NULL, ${now}, ${now}, NULL)
    `);
    await mustReject("credited_update", () => db.run(sql`
      UPDATE asset_deposits SET status = 'credited' WHERE id = ${id}
    `));
    await mustReject("ledger_link_update", () => db.run(sql`
      UPDATE asset_deposits SET ledger_transaction_id = ${"forbidden-ledger-link"} WHERE id = ${id}
    `));
    await mustReject("ton_ledger_insert", () => db.run(sql`
      INSERT INTO asset_ledger_entries
        (id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic)
      VALUES
        (${ledgerInsertId}, ${organizationId}, ${id + "_tx"}, ${accountId}, 'TON', 'ton-testnet', 'credit', '1')
    `));
    await db.run(sql`
      INSERT INTO asset_ledger_entries
        (id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic)
      VALUES
        (${ledgerUpdateId}, ${organizationId}, ${id + "_tx2"}, ${accountId}, 'USDT', 'other-network', 'credit', '1')
    `);
    await mustReject("ton_ledger_update", () => db.run(sql`
      UPDATE asset_ledger_entries SET asset_code = 'TON', network = 'ton-testnet'
      WHERE id = ${ledgerUpdateId}
    `));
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
