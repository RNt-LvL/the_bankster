import { GO_WASM_SMOKE_BASE64 } from "../lib/go-wasm-smoke.js";
import { runGoWASI } from "../lib/go-wasi.js";

export default async function () {
  const result = await runGoWASI(GO_WASM_SMOKE_BASE64, ['{"a":20,"b":22}']);
  let parsed;
  try { parsed = JSON.parse(result.stdout.trim()); }
  catch { throw new Error("GO_WASI_SMOKE_INVALID_OUTPUT:" + result.stdout.slice(0, 200)); }
  if (result.exitCode !== 0 || parsed.sum !== 42) {
    throw new Error("GO_WASI_SMOKE_FAILED");
  }
  return { ok: true, wasiAvailable: true, goWasmExecuted: true, sum: parsed.sum };
}
