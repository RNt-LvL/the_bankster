import { cache, fetch, tasks } from "sdk";
import { runTonTestnetSync } from "../lib/ton-testnet-sync-task.js";

export default async function (input) {
  return runTonTestnetSync(input, { cache, fetch, tasks });
}
