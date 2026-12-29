import { dispatchBanksterApi } from "../lib/bankster-api.js";

export default async function (input, ctx) {
  return dispatchBanksterApi("b2bTransferOwnership", input, ctx);
}
