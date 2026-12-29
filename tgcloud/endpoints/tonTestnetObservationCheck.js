import { dispatchBanksterApi } from "../lib/bankster-api.js";

export default async function (input, ctx) {
  return dispatchBanksterApi("tonTestnetObservationCheck", input, ctx);
}
