import { db } from "sdk";

const TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS bankster_ton_credit_disabled_insert
   BEFORE INSERT ON asset_deposits
   WHEN NEW.status = 'credited' OR NEW.ledger_transaction_id IS NOT NULL
   BEGIN
     INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata, created_at)
     VALUES (lower(hex(randomblob(16))), NEW.organization_id, NULL, 'ton.credit.blocked', 'deposit', NEW.id, json_object(), unixepoch());
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`,
  `CREATE TRIGGER IF NOT EXISTS bankster_ton_credit_disabled_update
   BEFORE UPDATE OF status, ledger_transaction_id ON asset_deposits
   WHEN NEW.status = 'credited' OR NEW.ledger_transaction_id IS NOT NULL
   BEGIN
     INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata, created_at)
     VALUES (lower(hex(randomblob(16))), NEW.organization_id, NULL, 'ton.credit.blocked', 'deposit', NEW.id, json_object(), unixepoch());
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`,
  `CREATE TRIGGER IF NOT EXISTS bankster_ton_ledger_credit_disabled_insert
   BEFORE INSERT ON asset_ledger_entries
   WHEN NEW.asset_code = 'TON' OR NEW.network LIKE 'ton-%'
   BEGIN
     INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata, created_at)
     VALUES (lower(hex(randomblob(16))), NEW.organization_id, NULL, 'ton.ledger.blocked', 'ledger_entry', NEW.id, json_object(), unixepoch());
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`,
  `CREATE TRIGGER IF NOT EXISTS bankster_ton_ledger_credit_disabled_update
   BEFORE UPDATE OF asset_code, network ON asset_ledger_entries
   WHEN NEW.asset_code = 'TON' OR NEW.network LIKE 'ton-%'
   BEGIN
     INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata, created_at)
     VALUES (lower(hex(randomblob(16))), NEW.organization_id, NULL, 'ton.ledger.blocked', 'ledger_entry', NEW.id, json_object(), unixepoch());
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`
];

export default async function () {
  const triggerNames = [
    "bankster_ton_credit_disabled_insert",
    "bankster_ton_credit_disabled_update",
    "bankster_ton_ledger_credit_disabled_insert",
    "bankster_ton_ledger_credit_disabled_update"
  ];
  const existingRows = await db.all(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (" +
      triggerNames.map((_, index) => ":name" + index).join(",") + ")",
    Object.fromEntries(triggerNames.map((name, index) => [":name" + index, name]))
  );
  const existing = new Set(existingRows.map((row) => row.name));
  for (let index = 0; index < TRIGGERS.length; index += 1) {
    if (existing.has(triggerNames[index])) continue;
    try { await db.run(TRIGGERS[index]); }
    catch (error) {
      throw new Error("TON_CREDIT_GUARD_DDL_" + index + ":" + String(error?.message ?? error));
    }
  }
  const rows = await db.all(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (" +
      triggerNames.map((_, index) => ":name" + index).join(",") + ")",
    Object.fromEntries(triggerNames.map((name, index) => [":name" + index, name]))
  );
  if (rows.length !== triggerNames.length) throw new Error("TON_CREDIT_GUARD_INCOMPLETE");
  return { ok: true, installed: rows.length, tonLedgerWritesBlocked: true, mainnetCreditEnabled: false };
}
