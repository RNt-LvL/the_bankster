import test from "node:test";
import assert from "node:assert/strict";
import {
  createTelegramServerlessClient,
  getVerifiedTelegramUserId,
  type TelegramServerlessApi
} from "../lib/telegram-serverless.ts";

test("wraps Telegram callback endpoint calls as promises", async () => {
  const api: TelegramServerlessApi = {
    call(name, input, callback) {
      assert.equal(name, "getTelegramProfile");
      assert.deepEqual(input, {});
      callback(null, { telegramUserId: 42, firstName: "Rin" });
    }
  };
  const client = createTelegramServerlessClient(api);
  assert.deepEqual(await client.call("getTelegramProfile"), {
    telegramUserId: 42,
    firstName: "Rin"
  });
});

test("rejects endpoint errors with their structured metadata", async () => {
  const expected = Object.assign(new Error("Not authorized"), {
    type: "UNAUTHORIZED",
    status: 401
  });
  const api: TelegramServerlessApi = {
    call(_name, _input, callback) { callback(expected); }
  };
  await assert.rejects(
    createTelegramServerlessClient(api).call("getTelegramProfile"),
    (error: unknown) => error === expected
  );
});

test("rejects invalid endpoint names and non-object input", async () => {
  const api: TelegramServerlessApi = {
    call(_name, _input, callback) { callback(null, {}); }
  };
  const client = createTelegramServerlessClient(api);
  await assert.rejects(client.call("../auth"), TypeError);
  await assert.rejects(
    client.call("getTelegramProfile", [] as unknown as Record<string, unknown>),
    TypeError
  );
});


test("accepts only positive safe Telegram user IDs from Serverless profiles", () => {
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: 42 }), 42);
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: 0 }), null);
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: -1 }), null);
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: Number.MAX_SAFE_INTEGER + 1 }), null);
  assert.equal(getVerifiedTelegramUserId({ id: 42 }), null);
  assert.equal(getVerifiedTelegramUserId(null), null);
  assert.equal(getVerifiedTelegramUserId([]), null);
});

test("a missing callback times out; a late response cannot restore a stale profile", async () => {
  let callback!: Parameters<TelegramServerlessApi["call"]>[2];
  const client = createTelegramServerlessClient({ call(_name, _input, cb) { callback = cb; } });
  const profile = client.call("getTelegramProfile", {}, { timeoutMs: 5 });
  await assert.rejects(profile, { name: "TimeoutError" });
  callback(null, { telegramUserId: 42 });
  await assert.rejects(profile, { name: "TimeoutError" });
});

test("aborting a pending call releases the caller and skips already cancelled calls", async () => {
  let calls = 0;
  const client = createTelegramServerlessClient({ call() { calls++; } });
  const controller = new AbortController();
  const pending = client.call("b2bCustomers", {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(client.call("b2bCustomers", {}, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

import { loadVerifiedSession } from "../lib/telegram-serverless.ts";
test("HTTP 200 without a usable profile needs a second signed server identity", async () => {
  const signal = new AbortController().signal;
  const err = Object.assign(new Error("Unexpected response"), { status: 200 });
  let calls = 0;
  let body: unknown = { status: 200, payload: { identity: { telegramUserId: 123 }, data: [] } };
  const client = createTelegramServerlessClient({ call(name, input, cb) {
    calls++;
    if (name === "getTelegramProfile") return cb(err);
    assert.equal(name, "b2bOrganizations");
    assert.equal(input.method, "GET");
    assert.equal(input.initData, "signed");
    cb(null, body);
  } });
  await assert.rejects(loadVerifiedSession(client, "", signal), err);
  assert.equal(calls, 1);
  assert.equal(getVerifiedTelegramUserId(await loadVerifiedSession(client, "signed", signal)), 123);
  body = { status: 401, payload: { identity: { telegramUserId: 123 }, data: [] } };
  await assert.rejects(loadVerifiedSession(client, "signed", signal), err);
  err.status = 401;
  await assert.rejects(loadVerifiedSession(client, "signed", signal), err);
  assert.equal(calls, 6);
});

import { createDirectTelegramServerlessClient, describeTelegramFailure, readTelegramLaunchData } from "../lib/telegram-serverless.ts";
const origin = "https://app8830868593.tgcloud.ai";
test("recovers a launch fragment without SDK and prefers it to a stale session", () => {
  const signed = "auth_date=42&opaque=%2B%26%3D&hash=synthetic";
  const context = { location: { origin, hash: "#app?tgWebAppData=" + encodeURIComponent(signed) }, Telegram: { WebApp: { initData: "older" } } };
  assert.equal(readTelegramLaunchData(context), signed);
  assert.equal(readTelegramLaunchData({ location: context.location }), signed);
  assert.equal(readTelegramLaunchData({ ...context, location: { origin, hash: "#tgWebAppData=a&tgWebAppData=b" } }), "");
  assert.equal(readTelegramLaunchData({ location: { origin, hash: "#tgWebAppUserId=42" } }), "");
});

test("direct transport sends launch data only to the pinned origin, never in the request URL", async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async (target, options) => {
    calls++;
    assert.match(String(target), /^https:\/\/app8830868593\.tgcloud\.ai\/api\/getTelegramProfile\?v=\d+$/);
    assert.equal(new Headers(options?.headers).get("Authorization"), `TMA ${btoa("opaque-signed-data")}`);
    assert.equal(options?.redirect, "error");
    assert.equal(options?.cache, "no-store");
    return Response.json({ ok: true, result: { telegramUserId: 42 } });
  };
  await assert.rejects(createDirectTelegramServerlessClient("https://other.invalid", "opaque-signed-data", fakeFetch).call("getTelegramProfile"), { type: "TG_INVALID_REQUEST" });
  await assert.rejects(createDirectTelegramServerlessClient(origin, "", fakeFetch).call("getTelegramProfile"), { type: "TG_INVALID_REQUEST" });
  assert.equal(await loadVerifiedSession(createDirectTelegramServerlessClient(origin, "opaque-signed-data", fakeFetch), "opaque-signed-data", new AbortController().signal).then(getVerifiedTelegramUserId), 42);
  assert.equal(calls, 1);
});

test("direct transport rejects HTTP 401 and an HTML or empty HTTP 200 without showing server text", async () => {
  for (const [status, text, type] of [[401, '{"ok":true,"result":{"telegramUserId":42}}', "TG_REJECTED"], [200, "<!doctype html>hidden", "TG_HTML"], [200, "", "TG_EMPTY"]] as const) {
    const client = createDirectTelegramServerlessClient(origin, "synthetic", async () => new Response(text, {status}));
    await assert.rejects(client.call("getTelegramProfile"), (error) => describeTelegramFailure(error) === `${type} · HTTP ${status}`);
  }
  assert.equal(describeTelegramFailure({type:"Bearer hidden", status: "secret", parameters: {code:"secret\n"}}), "TG_UNKNOWN");
});

test("legacy origin uses only the pinned project relay, without automatic mutation replay", async () => {
  let calls = 0;
  const client = createDirectTelegramServerlessClient("https://bankster-cdn.onrender.com", "opaque-synthetic", async (target, options) => {
    calls++;
    assert.match(String(target), /^https:\/\/br-little-pond-bg08380j-banksterrelay\.compute\.c-9\.eu-central-1\.aws\.neon\.tech\/api\/b2bCustomers$/);
    assert.equal(new Headers(options?.headers).get("Authorization"), null);
    assert.equal(new Headers(options?.headers).get("Content-Type"), "text/plain;charset=UTF-8");
    assert.deepEqual(JSON.parse(String(options?.body)), {authorization: `TMA ${btoa("opaque-synthetic")}`,input:{method:"POST",body:{name:"synthetic"}}});
    assert.equal(options?.credentials, "omit");
    assert.equal(options?.redirect, "error");
    return new Response("", { status: 502 });
  });
  await assert.rejects(client.call("b2bCustomers", {method:"POST",body:{name:"synthetic"}}));
  assert.equal(calls, 1);
});

import { awaitRenderGateway, createRenderTelegramClient } from "../lib/telegram-serverless.ts";
const render = "https://bankster-cdn.onrender.com";
test("Render tries direct Telegram only on login connectivity failure and pins the verified transport", async () => {
  const trace: string[] = [];
  const primary = createDirectTelegramServerlessClient(render, "synthetic", async () => {
    trace.push("primary"); throw new Error("Unavailable");
  });
  const fallback = createDirectTelegramServerlessClient(origin, "synthetic", async (target) => {
    trace.push(new URL(String(target)).pathname);
    if (new URL(String(target)).pathname === '/api/getTelegramProfile') return Response.json({ok:true,result:{telegramUserId:42}});
    return new Response("", {status:502});
  });
  const client = createRenderTelegramClient(primary, fallback);
  assert.equal(getVerifiedTelegramUserId(await client.call("getTelegramProfile")), 42);
  await assert.rejects(client.call("b2bCustomers", {method:"POST",body:{name:"synthetic"}}));
  assert.deepEqual(trace,["primary","/api/getTelegramProfile","/api/b2bCustomers"]);
});

test("Render never tries the alternate path after rejected credentials or a failed mutation", async () => {
  const primary = createDirectTelegramServerlessClient(render, "synthetic", async (target) => {
    if (new URL(String(target)).pathname.endsWith("getTelegramProfile")) return new Response("", {status:401});
    throw new Error("Unavailable");
  });
  let fallbackCalls = 0;
  const fallback = createDirectTelegramServerlessClient(origin, "synthetic", async () => {
    fallbackCalls++; return Response.json({ok:true,result:{telegramUserId:42}});
  });
  const client = createRenderTelegramClient(primary, fallback);
  await assert.rejects(client.call("getTelegramProfile"), {type:"TG_REJECTED",status:401});
  await assert.rejects(client.call("b2bCustomers", {method:"POST"}), {type:"TG_NETWORK"});
  assert.equal(fallbackCalls,0);
});

const renderGateway = "https://the-bankster-preview.onrender.com";
test("second ingress is a pinned simple POST; it is selected only after a verified profile", async () => {
  let neon = 0, renderCalls = 0, frame = 0;
  const client = createRenderTelegramClient(
    createDirectTelegramServerlessClient(render, "opaque synthetic", async () => { neon++; throw new TypeError("Unavailable"); }),
    createDirectTelegramServerlessClient(origin, "opaque synthetic", async () => { frame++; throw new TypeError("Unavailable"); }),
    createDirectTelegramServerlessClient(renderGateway, "opaque synthetic", async (target, options) => {
      renderCalls++;
      const name = renderCalls === 1 ? "getTelegramProfile" : "b2bCustomers";
      assert.equal(target, `${renderGateway}/api/bankster-relay/${name}`);
      assert.equal(options?.credentials, "omit");
      assert.equal(options?.redirect, "error");
      assert.equal(new Headers(options?.headers).get("Content-Type"), "text/plain;charset=UTF-8");
      assert.equal(new Headers(options?.headers).get("Authorization"), null);
      assert.equal(JSON.parse(String(options?.body)).authorization, `TMA ${btoa("opaque synthetic")}`);
      return renderCalls === 1 ? Response.json({ok:true,result:{telegramUserId:42}}) : new Response("", {status:502});
    }),
    async () => { assert.equal(frame,1); assert.equal(renderCalls,0); }
  );
  assert.equal(getVerifiedTelegramUserId(await client.call("getTelegramProfile")), 42);
  await assert.rejects(client.call("b2bCustomers", {method:"POST"}), {status:502});
  assert.deepEqual([neon,renderCalls,frame],[1,2,1]);
});

test("a fast transport credential rejection never probes the cold gateway", async () => {
  for (const status of [401, 403]) {
    const client = createRenderTelegramClient(
      createDirectTelegramServerlessClient(render, "synthetic", async () => { throw new TypeError("Offline"); }),
      createDirectTelegramServerlessClient(origin, "synthetic", async () => new Response("", {status})),
      createDirectTelegramServerlessClient(renderGateway, "synthetic", async () => { throw new Error("Unexpected POST"); }),
      async () => { throw new Error("Unexpected readiness check"); }
    );
    await assert.rejects(client.call("getTelegramProfile"), {type:"TG_REJECTED",status});
  }
});

test("credential-free wake-up waits for the real gateway and has a deadline", async () => {
  let probes = 0;
  await awaitRenderGateway(async (url, options) => {
    assert.equal(url, renderGateway + '/api/bankster-relay/getTelegramProfile');
    assert.equal(options?.method, 'GET');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.body, undefined);
    assert.equal(options?.headers, undefined);
    probes++;
    if (probes === 1) throw new TypeError('Loading page blocked by CORS');
    if (probes === 2) return new Response('<html>Starting up</html>', {headers:{'Content-Type':'text/html'}});
    if (probes === 3) return new Response(null, {status:503});
    return Response.json({ready:true,service:'bankster-telegram-relay'});
  }, undefined, 1_000, 1);
  assert.equal(probes, 4);
  await assert.rejects(awaitRenderGateway(async () => new Response(null,{status:404})), {type:'TG_GATEWAY_NOT_READY',status:404});
  await assert.rejects(awaitRenderGateway(async () => Response.json({ready:true}), undefined, 100, 1), {type:'TG_GATEWAY_NOT_READY'});
  await assert.rejects(awaitRenderGateway(async (_, options) => new Promise((_,reject) => {
    options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted','AbortError')));
  }), undefined, 10, 1), {type:'TG_GATEWAY_TIMEOUT'});
});
