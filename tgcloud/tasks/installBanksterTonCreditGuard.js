import { db } from "sdk";
import { sql } from "sdk/db";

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
  for (let index = 0; index < TRIGGERS.length; index += 1) {
    try { await db.run(sql.raw(TRIGGERS[index])); }
    catch (error) {
      throw new Error("TON_CREDIT_GUARD_DDL_" + index + ":" + String(error?.message ?? error));
    }
  }
  return { ok: true, installed: TRIGGERS.length, tonLedgerWritesBlocked: true, mainnetCreditEnabled: false };
}
