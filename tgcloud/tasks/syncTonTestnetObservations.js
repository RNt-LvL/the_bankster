import { guardTestnetWrites } from "../lib/ton-testnet-write-guard.js";
import { cache, db, fetch, tasks } from "sdk";
import { runTonTestnetSQLiteSync } from "../lib/ton-testnet-sqlite.js";

export default async function (input) {
  if (!Number.isSafeInteger(input?.telegramUserId) || input.telegramUserId <= 0) {
    return { status: "rejected", reason: "verified_telegram_user_required" };
  }
  // An import marker does not establish current membership in Neon.
  const mode = await db.get("SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode' LIMIT 1", {});
  if (mode?.config_value !== "sqlite_only") return { status: "skipped", reason: "sqlite_not_active", enqueued: 0 };
  return runTonTestnetSQLiteSync(input, { cache, db: guardTestnetWrites(db, input.organizationId, input.telegramUserId), fetch, tasks });
}
