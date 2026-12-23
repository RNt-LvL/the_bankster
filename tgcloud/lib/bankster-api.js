import { cache, db, EndpointError, fetch, tasks } from "sdk";
import { sql } from "sdk/db";
import { dispatchBanksterApiCore } from "./bankster-api-core.js";

export function dispatchBanksterApi(route, input, ctx) {
  return dispatchBanksterApiCore(route, input, ctx, { cache, db, EndpointError, fetch, sql, tasks });
}
