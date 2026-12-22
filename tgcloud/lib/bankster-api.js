import { cache, EndpointError, fetch, tasks } from "sdk";
import { dispatchBanksterApiCore } from "./bankster-api-core.js";

export function dispatchBanksterApi(route, input, ctx) {
  return dispatchBanksterApiCore(route, input, ctx, { cache, EndpointError, fetch, tasks });
}
