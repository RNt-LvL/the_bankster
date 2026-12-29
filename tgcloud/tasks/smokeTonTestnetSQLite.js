import { db } from "sdk";
import { handleTonTestnetSQLite, runTonTestnetSQLiteSync } from "../lib/ton-testnet-sqlite.js";

export default async function () {
  const suffix = crypto.randomUUID().replace(/-/g, "");
  const organizationId = "ton_sqlite_smoke_" + suffix;
  const telegramUserId = 900000000000000 + Math.floor(Math.random() * 1000000);
  const userId = "tg_" + telegramUserId;
  const address = "0QD-SuoCHsCL2pIZfE8IAKsjc0aDpDUQAoo-ALHl2mje04A-";
  const normalizedAddress = "0:fe4aea021ec08bda92197c4f0800ab23734683a43510028a3e00b1e5da68ded3";
  const transactionHash = "00".repeat(32);
  const logicalTime = "10000";
  const providerPayload = { ok: true, result: [{
    utime: 1700000000,
    transaction_id: { hash: transactionHash, lt: logicalTime },
    in_msg: { source: "0:" + "b".repeat(64), destination: normalizedAddress, value: "1000000000" },
    out_msgs: []
  }] };
  const fetchFixture = async () => ({
    ok: true,
    status: 200,
    json: async () => providerPayload,
    text: async () => JSON.stringify(providerPayload)
  });
  let queued = null;
  try {
    await db.run(
      "INSERT INTO bankster_migration_runs (id,source_version,source_digest,status,row_counts,imported_at) " +
      "VALUES (:id,1,:digest,'importing','{}',unixepoch())",
      { ":id": organizationId, ":digest": suffix.padEnd(64, "0") }
    );
    await db.run(
      "INSERT INTO app_users (id,auth_subject,created_at,updated_at) VALUES (:id,:subject,unixepoch(),unixepoch())",
      { ":id": userId, ":subject": "telegram:" + telegramUserId }
    );
    await db.run(
      "INSERT INTO organizations (id,name,owner_user_id,created_at,updated_at) VALUES (:id,'TON SQLite smoke',:owner,unixepoch(),unixepoch())",
      { ":id": organizationId, ":owner": userId }
    );
    await db.run(
      "INSERT INTO organization_memberships (id,organization_id,user_id,role,joined_at,created_at) VALUES (:id,:org,:user,'owner',unixepoch(),unixepoch())",
      { ":id": organizationId + ":" + userId, ":org": organizationId, ":user": userId }
    );
    await db.run(
      "UPDATE bankster_migration_runs SET status='complete',imported_at=unixepoch() WHERE id=:id",
      { ":id": organizationId }
    );

    const response = await handleTonTestnetSQLite({
      route: "tonTestnetDeposits",
      method: "POST",
      query: {},
      body: { organizationId, address },
      telegramUserId,
      db,
      fetch: async () => ({ ok: true, json: async () => ({ ok: true, result: [] }) }),
      tasks: { enqueue: async (name, input, options) => { queued = { name, input, options }; } }
    });
    if (response?.status !== 200) throw new Error("TON_SQLITE_PROVIDER_SMOKE_FAILED:" + response?.payload?.error);
    if (response?.payload?.observationOnly !== true || response?.payload?.ledgerCredited !== false ||
        response?.payload?.finalityStatus !== "unverified") throw new Error("TON_SQLITE_OBSERVATION_POLICY_FAILED");
    await db.run(
      "UPDATE asset_chain_watch_addresses SET history_backfill_complete=0 WHERE organization_id=:org AND address=:address",
      { ":org": organizationId, ":address": normalizedAddress }
    );
    let taskQueued = null;
    const fakePage = { ok: true, result: Array.from({ length: 100 }, (_, index) => ({
      transaction_id: { hash: index.toString(16).padStart(64, "0"), lt: String(10000 - index) },
      in_msg: { value: "1000000000", destination: index === 0 ? normalizedAddress : "0:" + "c".repeat(64),
        source: "0:" + "b".repeat(64) },
      utime: 1760000000
    })) };
    const taskResult = await runTonTestnetSQLiteSync(
      { organizationId, address, telegramUserId, consecutiveFailures: 0 },
      {
        db,
        cache: { add: async () => true, delete: async () => {} },
        fetch: async () => ({ ok: true, json: async () => fakePage }),
        tasks: { enqueue: async (name, input, options) => { taskQueued = { name, input, options }; } }
      }
    );
    if (taskResult.status !== "requeued" || !taskQueued ||
        taskQueued.name !== "syncTonTestnetObservations" ||
        taskQueued.input.telegramUserId !== telegramUserId) {
      throw new Error("TON_SQLITE_BACKGROUND_CONTINUATION_FAILED:" + JSON.stringify({ taskResult, taskQueued }));
    }

    const observations = await db.get(
      "SELECT count(*) AS total FROM asset_chain_observations WHERE organization_id=:org AND network='ton-testnet'",
      { ":org": organizationId }
    );
    const firstObservation = await db.get(
      "SELECT transaction_hash FROM asset_chain_observations WHERE organization_id=:org AND network='ton-testnet' ORDER BY block_utime DESC LIMIT 1",
      { ":org": organizationId }
    );
    if (!firstObservation?.transaction_hash) throw new Error("TON_SQLITE_TESTNET_TRANSACTION_NOT_FOUND");
    const recheck = await handleTonTestnetSQLite({
      route: "tonTestnetObservationCheck",
      method: "POST",
      query: {},
      body: { organizationId, transactionHash: firstObservation.transaction_hash },
      telegramUserId,
      db,
      fetch: fetchFixture,
      tasks: { enqueue: async () => {} }
    });
    if (recheck?.status !== 200) throw new Error("TON_SQLITE_OBSERVATION_RECHECK_FAILED:" + recheck?.payload?.error);
    if (recheck?.payload?.finalityStatus !== "unverified" || recheck?.payload?.ledgerCredited !== false) {
      throw new Error("TON_SQLITE_RECHECK_POLICY_FAILED");
    }
    const credited = await db.get(
      "SELECT (SELECT count(*) FROM asset_ledger_transactions WHERE organization_id=:org) + " +
      "(SELECT count(*) FROM asset_deposits WHERE organization_id=:org) AS total",
      { ":org": organizationId }
    );
    const invalidFinality = await db.get(
      "SELECT count(*) AS total FROM asset_chain_observations WHERE organization_id=:org AND finality_status <> 'unverified'",
      { ":org": organizationId }
    );
    if (Number(observations?.total ?? 0) < 1) throw new Error("TON_SQLITE_TESTNET_TRANSACTION_NOT_FOUND");
    if (Number(credited?.total ?? 0) !== 0 || Number(invalidFinality?.total ?? 0) !== 0) {
      throw new Error("TON_SQLITE_CREDIT_OR_FINALITY_GUARD_FAILED");
    }
    let creditBlocked = false;
    try {
      await db.run(
        "INSERT INTO asset_deposits (id,organization_id,account_id,asset_code,network,deposit_address,transaction_hash,message_index,amount_atomic,confirmations,status,ledger_transaction_id,verified_proof_id) " +
        "VALUES (:id,:org,'smoke-account','TON','ton-testnet',:address,:hash,0,'1',0,'credited','smoke-ledger','smoke-proof')",
        { ":id": "ton_credit_guard_smoke_" + suffix, ":org": organizationId, ":address": normalizedAddress, ":hash": "C".repeat(64) }
      );
    } catch (error) {
      creditBlocked = String(error?.message ?? error).includes("TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION");
    }
    if (!creditBlocked) throw new Error("TON_CREDIT_GUARD_DID_NOT_BLOCK");
    const observedDepositId = "ton_credit_guard_update_" + suffix;
    await db.run(
      "INSERT INTO asset_deposits (id,organization_id,account_id,asset_code,network,deposit_address,transaction_hash,message_index,amount_atomic,confirmations,status) " +
      "VALUES (:id,:org,'smoke-account','TON','ton-testnet',:address,:hash,0,'1',0,'detected')",
      { ":id": observedDepositId, ":org": organizationId, ":address": normalizedAddress, ":hash": "D".repeat(64) }
    );
    let updateCreditBlocked = false;
    try {
      await db.run("UPDATE asset_deposits SET status='credited',ledger_transaction_id='smoke-ledger',verified_proof_id='smoke-proof' WHERE id=:id", { ":id": observedDepositId });
    } catch (error) {
      updateCreditBlocked = String(error?.message ?? error).includes("TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION");
    }
    if (!updateCreditBlocked) throw new Error("TON_CREDIT_UPDATE_GUARD_DID_NOT_BLOCK");
    let ledgerInsertBlocked = false;
    try {
      await db.run(
        "INSERT INTO asset_ledger_entries (id,organization_id,transaction_id,account_id,asset_code,network,direction,amount_atomic) " +
        "VALUES (:id,:org,'smoke-tx','smoke-account','TON','ton-testnet','credit','1')",
        { ":id": "ton_ledger_guard_insert_" + suffix, ":org": organizationId }
      );
    } catch (error) {
      ledgerInsertBlocked = String(error?.message ?? error).includes("TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION");
    }
    if (!ledgerInsertBlocked) throw new Error("TON_LEDGER_INSERT_GUARD_DID_NOT_BLOCK");

    const nonTonLedgerId = "ton_ledger_guard_update_" + suffix;
    await db.run(
      "INSERT INTO asset_ledger_entries (id,organization_id,transaction_id,account_id,asset_code,network,direction,amount_atomic) " +
      "VALUES (:id,:org,'smoke-tx','smoke-account','USD','bank','credit','1')",
      { ":id": nonTonLedgerId, ":org": organizationId }
    );
    let ledgerUpdateBlocked = false;
    try {
      await db.run("UPDATE asset_ledger_entries SET asset_code='TON',network='ton-testnet' WHERE id=:id", { ":id": nonTonLedgerId });
    } catch (error) {
      ledgerUpdateBlocked = String(error?.message ?? error).includes("TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION");
    }
    if (!ledgerUpdateBlocked) throw new Error("TON_LEDGER_UPDATE_GUARD_DID_NOT_BLOCK");
    return {
      ok: true,
      providerAdapterResponded: true,
      observations: Number(observations?.total ?? 0),
      backgroundContinuationPrepared: Boolean(taskQueued),
      ledgerTransactions: 0,
      deposits: 0,
      finality: "unverified",
      creditGuardBlocked: true,
      creditUpdateGuardBlocked: true,
      ledgerInsertGuardBlocked: true,
      ledgerUpdateGuardBlocked: true
    };
  } finally {
    await db.run("DELETE FROM asset_chain_observation_checks WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM asset_chain_observations WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM asset_chain_watch_addresses WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM asset_ledger_entries WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM asset_ledger_transactions WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM asset_deposits WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM asset_accounts WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM organization_audit_events WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM organization_memberships WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM organizations WHERE id=:org", { ":org": organizationId });
    await db.run("DELETE FROM app_users WHERE id=:user", { ":user": userId });
    await db.run("DELETE FROM bankster_migration_runs WHERE id=:org", { ":org": organizationId });
  }
}
