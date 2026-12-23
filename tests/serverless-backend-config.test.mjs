import test from "node:test";
import assert from "node:assert/strict";
import { BANKSTER_BACKEND } from "../tgcloud/lib/backend-config.js";

test("existing Telegram Serverless project is pinned to the production Neon branch", () => {
  const url = new URL(BANKSTER_BACKEND.baseUrl);
  assert.equal(BANKSTER_BACKEND.environment, "production");
  assert.equal(BANKSTER_BACKEND.branchId, "br-little-pond-bg08380j");
  assert.ok(url.hostname.startsWith(BANKSTER_BACKEND.branchId + "-"));
  assert.equal(url.protocol, "https:");
});
