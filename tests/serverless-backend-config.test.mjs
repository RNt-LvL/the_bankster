import test from "node:test";
import assert from "node:assert/strict";
import { BANKSTER_BACKEND } from "../tgcloud/lib/backend-config.js";

test("Telegram Serverless backend is explicitly pinned to the isolated test branch", () => {
  const url = new URL(BANKSTER_BACKEND.baseUrl);
  assert.equal(BANKSTER_BACKEND.environment, "test");
  assert.equal(BANKSTER_BACKEND.branchId, "br-gentle-salad-bgd000mg");
  assert.ok(url.hostname.startsWith(BANKSTER_BACKEND.branchId + "-"));
  assert.equal(url.protocol, "https:");
});
