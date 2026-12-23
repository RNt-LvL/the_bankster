import { db } from "sdk";

export default async function () {
  const id = "ton_credit_guard_smoke_" + crypto.randomUUID().replace(/-/g, "");
  const ledgerInsertId = id + "_ledger_insert";
  const ledgerUpdateId = id + "_ledger_update";
  const organizationId = "ton_credit_guard_smoke_org";
  const accountId = "ton_credit_guard_smoke_account";
  const now = Math.floor(Date.now() / 1000);
  const address = "0:" + "a".repeat(64);
  const transactionHash = "b".repeat(64);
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
      "INSERT INTO asset_deposits " +
      "(id, organization_id, account_id, asset_code, network, deposit_address, transaction_hash, " +
      "message_index, amount_atomic, confirmations, status, ledger_transaction_id, verified_proof_id) " +
      "VALUES (:id, :org, :account, 'TON', 'ton-testnet', :address, :hash, 0, '1', 0, 'credited', :ledger, :proof)",
      { ":id": id, ":org": organizationId, ":account": accountId, ":address": address,
        ":hash": transactionHash, ":ledger": "forbidden-ledger", ":proof": "forbidden-proof" }
    ));
    await db.run(
      "INSERT INTO asset_deposits " +
      "(id, organization_id, account_id, asset_code, network, deposit_address, transaction_hash, " +
      "message_index, amount_atomic, confirmations, status) " +
      "VALUES (:id, :org, :account, 'TON', 'ton-testnet', :address, :hash, 0, '1', 0, 'detected')",
      { ":id": id, ":org": organizationId, ":account": accountId, ":address": address, ":hash": transactionHash }
    );
    await mustReject("credited_update", () => db.run(
      "UPDATE asset_deposits SET status='credited' WHERE id=:id",
      { ":id": id }
    ));
    await mustReject("ledger_link_update", () => db.run(
      "UPDATE asset_deposits SET ledger_transaction_id=:ledger, verified_proof_id=:proof WHERE id=:id",
      { ":ledger": "forbidden-ledger-link", ":proof": "forbidden-proof", ":id": id }
    ));
    await mustReject("ton_ledger_insert", () => db.run(
      "INSERT INTO asset_ledger_entries " +
      "(id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic) " +
      "VALUES (:id, :org, :tx, :account, 'TON', 'ton-testnet', 'credit', '1')",
      { ":id": ledgerInsertId, ":org": organizationId, ":tx": id + "_tx", ":account": accountId }
    ));
    await db.run(
      "INSERT INTO asset_ledger_entries " +
      "(id, organization_id, transaction_id, account_id, asset_code, network, direction, amount_atomic) " +
      "VALUES (:id, :org, :tx, :account, 'USDT', 'other-network', 'credit', '1')",
      { ":id": ledgerUpdateId, ":org": organizationId, ":tx": id + "_tx2", ":account": accountId }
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
    await db.run(
      "DELETE FROM asset_ledger_entries WHERE id IN (:insert_id, :update_id)",
      { ":insert_id": ledgerInsertId, ":update_id": ledgerUpdateId }
    );
    await db.run("DELETE FROM asset_deposits WHERE id=:id", { ":id": id });
  }
}
