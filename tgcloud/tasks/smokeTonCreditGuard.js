import { db } from "sdk";

export default async function () {
  const id = "ton_credit_guard_smoke_" + crypto.randomUUID().replace(/-/g, "");
  const ledgerInsertId = id + "_ledger_insert";
  const ledgerUpdateId = id + "_ledger_update";
  const duplicateDepositId = id + "_deposit_duplicate";
  const observationId = id + "_observation";
  const duplicateObservationId = id + "_observation_duplicate";
  const ledgerTransactionId = id + "_ledger_transaction";
  const duplicateLedgerTransactionId = id + "_ledger_transaction_duplicate";
  const organizationId = "ton_credit_guard_smoke_org";
  const accountId = "ton_credit_guard_smoke_account";
  const address = "0:" + "a".repeat(64);
  const transactionHash = "b".repeat(64);
  const mustRejectConstraint = async (label, operation) => {
    try { await operation(); }
    catch (error) {
      if (/unique|constraint|duplicate/i.test(String(error?.message ?? error))) return;
      throw new Error("TON_REPLAY_GUARD_WRONG_ERROR:" + label + ":" + String(error?.message ?? error));
    }
    throw new Error("TON_REPLAY_GUARD_BYPASS:" + label);
  };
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
    await mustRejectConstraint("duplicate_deposit", () => db.run(
      "INSERT INTO asset_deposits " +
      "(id, organization_id, account_id, asset_code, network, deposit_address, transaction_hash, " +
      "message_index, amount_atomic, confirmations, status) " +
      "VALUES (:id, :org, :account, 'TON', 'ton-testnet', :address, :hash, 0, '1', 0, 'detected')",
      { ":id": duplicateDepositId, ":org": organizationId, ":account": accountId, ":address": address, ":hash": transactionHash }
    ));

    await db.run(
      "INSERT INTO asset_chain_observations " +
      "(id, organization_id, watch_address_id, network, transaction_hash, destination_address, amount_atomic) " +
      "VALUES (:id, :org, :watch, 'ton-testnet', :hash, :address, '1')",
      { ":id": observationId, ":org": organizationId, ":watch": id + "_watch", ":hash": "c".repeat(64), ":address": address }
    );
    await mustRejectConstraint("duplicate_observation", () => db.run(
      "INSERT INTO asset_chain_observations " +
      "(id, organization_id, watch_address_id, network, transaction_hash, destination_address, amount_atomic) " +
      "VALUES (:id, :org, :watch, 'ton-testnet', :hash, :address, '1')",
      { ":id": duplicateObservationId, ":org": organizationId, ":watch": id + "_watch", ":hash": "c".repeat(64), ":address": address }
    ));

    await db.run(
      "INSERT INTO asset_ledger_transactions (id, organization_id, idempotency_key, operation_type, metadata) " +
      "VALUES (:id, :org, :key, 'deposit_credit', '{}')",
      { ":id": ledgerTransactionId, ":org": organizationId, ":key": id + "_idempotency" }
    );
    await mustRejectConstraint("duplicate_ledger_idempotency_key", () => db.run(
      "INSERT INTO asset_ledger_transactions (id, organization_id, idempotency_key, operation_type, metadata) " +
      "VALUES (:id, :org, :key, 'deposit_credit', '{}')",
      { ":id": duplicateLedgerTransactionId, ":org": organizationId, ":key": id + "_idempotency" }
    ));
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
      replayGuards: ["deposit_network_transaction_message_index", "observation_organization_network_transaction", "ledger_organization_idempotency_key"],
      ledgerCreditEnabled: false
    };
  } finally {
    await db.run("DELETE FROM asset_ledger_transactions WHERE id IN (:id, :duplicate_id)",
      { ":id": ledgerTransactionId, ":duplicate_id": duplicateLedgerTransactionId });
    await db.run("DELETE FROM asset_chain_observations WHERE id IN (:id, :duplicate_id)",
      { ":id": observationId, ":duplicate_id": duplicateObservationId });
    await db.run(
      "DELETE FROM asset_ledger_entries WHERE id IN (:insert_id, :update_id)",
      { ":insert_id": ledgerInsertId, ":update_id": ledgerUpdateId }
    );
    await db.run("DELETE FROM asset_deposits WHERE id IN (:id, :duplicate_id)", { ":id": id, ":duplicate_id": duplicateDepositId });
  }
}
