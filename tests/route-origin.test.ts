import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as telegramLogin } from "../app/api/auth/telegram/route.ts";
import { POST as telegramLogout } from "../app/api/auth/logout/route.ts";
import { POST as workspaceBootstrap } from "../app/api/b2b/workspace/route.ts";

function post(url: string, headers: Record<string, string> = {}, body = "{}") {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body
  });
}

test("Telegram login route rejects cross-origin requests before checking server configuration", async () => {
  const response = await telegramLogin(post(
    "https://bankster.test/api/auth/telegram",
    { origin: "https://attacker.test" },
    JSON.stringify({ initData: "untrusted" })
  ));

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Cross-origin request rejected." });
});

test("Telegram logout route rejects missing Origin and cross-site Fetch Metadata", async () => {
  const missingOrigin = await telegramLogout(post("https://bankster.test/api/auth/logout"));
  assert.equal(missingOrigin.status, 403);

  const crossSite = await telegramLogout(post("https://bankster.test/api/auth/logout", {
    origin: "https://bankster.test",
    "sec-fetch-site": "cross-site"
  }));
  assert.equal(crossSite.status, 403);
});

test("workspace bootstrap route rejects cross-origin requests before session or database access", async () => {
  const response = await workspaceBootstrap(post(
    "https://bankster.test/api/b2b/workspace",
    { origin: "https://attacker.test" }
  ));

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "invalid_origin" });
});

test("workspace bootstrap requires authentication even for same-origin requests", async () => {
  const response = await workspaceBootstrap(post(
    "https://bankster.test/api/b2b/workspace",
    { origin: "https://bankster.test", "sec-fetch-site": "same-origin" }
  ));

  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthenticated" });
});
