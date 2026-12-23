import { cache, db, fetch, tasks } from "sdk";
import { runTonTestnetSQLiteSync } from "../lib/ton-testnet-sqlite.js";
import { runTonTestnetSync } from "../lib/ton-testnet-sync-task.js";

export default async function (input) {
  if (Number.isSafeInteger(input?.telegramUserId)) return runTonTestnetSQLiteSync(input, { cache, db, fetch, tasks });
  return runTonTestnetSync(input, { cache, fetch, tasks });
}
