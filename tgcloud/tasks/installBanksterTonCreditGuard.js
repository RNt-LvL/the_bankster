import { db } from "sdk";
import { sql } from "sdk/db";

const TRIGGERS = [
  ["bankster_ton_credit_disabled_insert", `CREATE TRIGGER IF NOT EXISTS bankster_ton_credit_disabled_insert
   BEFORE INSERT ON asset_deposits
   WHEN NEW.status = 'credited' OR NEW.ledger_transaction_id IS NOT NULL
   BEGIN
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`],
  ["bankster_ton_credit_disabled_update", `CREATE TRIGGER IF NOT EXISTS bankster_ton_credit_disabled_update
   BEFORE UPDATE OF status, ledger_transaction_id ON asset_deposits
   WHEN NEW.status = 'credited' OR NEW.ledger_transaction_id IS NOT NULL
   BEGIN
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`],
  ["bankster_ton_ledger_credit_disabled_insert", `CREATE TRIGGER IF NOT EXISTS bankster_ton_ledger_credit_disabled_insert
   BEFORE INSERT ON asset_ledger_entries
   WHEN NEW.asset_code = 'TON' OR NEW.network LIKE 'ton-%'
   BEGIN
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`],
  ["bankster_ton_ledger_credit_disabled_update", `CREATE TRIGGER IF NOT EXISTS bankster_ton_ledger_credit_disabled_update
   BEFORE UPDATE OF asset_code, network ON asset_ledger_entries
   WHEN NEW.asset_code = 'TON' OR NEW.network LIKE 'ton-%'
   BEGIN
     SELECT RAISE(ABORT, 'TON_CREDIT_DISABLED_UNTIL_VERIFIER_INTEGRATION');
   END`]
];

export default async function () {
  const names = TRIGGERS.map(([name]) => name);
  const existingRows = await db.all(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (" +
      names.map((_, index) => ":name" + index).join(",") + ")",
    Object.fromEntries(names.map((name, index) => [":name" + index, name]))
  );
  const existing = new Set(existingRows.map((row) => row.name));
  for (let index = 0; index < TRIGGERS.length; index += 1) {
    if (existing.has(names[index])) continue;
    try { await db.run(sql.raw(TRIGGERS[index][1])); }
    catch (error) {
      throw new Error("TON_CREDIT_GUARD_DDL_" + index + ":" + String(error?.message ?? error));
    }
  }
  const rows = await db.all(
    "SELECT name FROM sqlite_master WHERE type='trigger' AND name IN (" +
      names.map((_, index) => ":name" + index).join(",") + ")",
    Object.fromEntries(names.map((name, index) => [":name" + index, name]))
  );
  if (rows.length !== names.length) throw new Error("TON_CREDIT_GUARD_INCOMPLETE");
  return { ok: true, installed: rows.length, tonLedgerWritesBlocked: true, mainnetCreditEnabled: false };
}
