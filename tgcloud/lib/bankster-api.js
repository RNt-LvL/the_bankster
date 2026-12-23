import { cache, db, EndpointError, fetch, sql, tasks } from "sdk";
import { dispatchBanksterApiCore } from "./bankster-api-core.js";
import { db } from "sdk";
import { sql } from "sdk/db";

export function dispatchBanksterApi(route, input, ctx) {
  return dispatchBanksterApiCore(route, input, ctx, { cache, EndpointError, fetch, tasks });
}
