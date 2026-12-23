import { cache, db, fetch, tasks } from "sdk";
import { runTonTestnetSQLiteSync } from "../lib/ton-testnet-sqlite.js";

export default async function (input) {
  if (!Number.isSafeInteger(input?.telegramUserId) || input.telegramUserId <= 0) {
    return { status: "rejected", reason: "verified_telegram_user_required" };
  }
  return runTonTestnetSQLiteSync(input, { cache, db, fetch, tasks });
}
