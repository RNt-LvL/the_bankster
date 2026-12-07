import assert from "node:assert/strict";
import test from "node:test";
import { getDatabaseConnectionString } from "../lib/database-url.ts";

test("prefers restricted runtime database URL when configured", () => {
  assert.equal(getDatabaseConnectionString({ BANKSTER_DATABASE_URL: "postgresql://runtime", DATABASE_URL: "postgresql://owner" }), "postgresql://runtime");
});

test("falls back to existing DATABASE_URL when runtime URL is absent", () => {
  assert.equal(getDatabaseConnectionString({ DATABASE_URL: "postgresql://owner" }), "postgresql://owner");
});

test("ignores blank runtime URL and trims configured values", () => {
  assert.equal(getDatabaseConnectionString({ BANKSTER_DATABASE_URL: "  ", DATABASE_URL: " postgresql://owner " }), "postgresql://owner");
});

test("returns undefined when neither connection is configured", () => {
  assert.equal(getDatabaseConnectionString({}), undefined);
});
