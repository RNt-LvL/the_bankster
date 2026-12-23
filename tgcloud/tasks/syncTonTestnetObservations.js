import { cache, db, fetch, tasks } from "sdk";
import { runTonTestnetSQLiteSync } from "../lib/ton-testnet-sqlite.js";

export default async function (input) {
  return runTonTestnetSQLiteSync(input, { cache, db, fetch, tasks });
}
