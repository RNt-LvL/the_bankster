import test from "node:test";
import assert from "node:assert/strict";
import { base64UrlEncode, utf8Decode, utf8Encode } from "../tgcloud/lib/encoding.js";

test("UTF-8 codec round-trips ASCII, Cyrillic, and supplementary characters", () => {
  const value = "Bankster — Привет — TON 🪙";
  assert.equal(utf8Decode(utf8Encode(value)), value);
});

test("base64url encoder emits unpadded URL-safe output", () => {
  const bytes = Uint8Array.from({ length: 32 }, (_, index) => index);
  const encoded = base64UrlEncode(bytes);
  assert.equal(encoded.length, 43);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
});
