import test from "node:test";
import assert from "node:assert/strict";
import { parseTONValidatorSetConfigCell } from "../tgcloud/lib/ton-validator-set.js";

function pushUInt(bits, value, width) {
  const n = BigInt(value);
  for (let i = width - 1; i >= 0; i -= 1) bits.push(Number((n >> BigInt(i)) & 1n));
}
function pack(bits) {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i += 1) {
    if (bits[i]) out[i >>> 3] |= 1 << (7 - (i & 7));
  }
  return out;
}
function fixture({ totalWeight = 100n, descriptorTag = 0x53, publicKeyByte = 0x11 } = {}) {
  const publicKey = new Uint8Array(32).fill(publicKeyByte);
  const configBits = [];
  pushUInt(configBits, 0x12, 8);
  pushUInt(configBits, 100, 32);
  pushUInt(configBits, 200, 32);
  pushUInt(configBits, 1, 16);
  pushUInt(configBits, 1, 16);
  pushUInt(configBits, totalWeight, 64);
  pushUInt(configBits, 1, 1); // HashmapE dictionary present

  const dictionaryBits = [0]; // hml_short: a 16-bit zero key
  for (let i = 0; i < 16; i += 1) dictionaryBits.push(1); // unary length 16
  dictionaryBits.push(0); // unary terminator
  pushUInt(dictionaryBits, 0, 16); // validator dictionary key
  pushUInt(dictionaryBits, descriptorTag, 8);
  pushUInt(dictionaryBits, 0x8e81278a, 32);
  for (const byte of publicKey) pushUInt(dictionaryBits, byte, 8);
  pushUInt(dictionaryBits, 100, 64);

  return {
    rootIndex: 0,
    cells: [
      { index: 0, bitLength: configBits.length, data: pack(configBits), refs: [1], exotic: false, levelMask: 0 },
      { index: 1, bitLength: dictionaryBits.length, data: pack(dictionaryBits), refs: [], exotic: false, levelMask: 0 }
    ]
  };
}

test("parses a bounded ConfigParam 34 validators_ext cell", async () => {
  const parsed = await parseTONValidatorSetConfigCell(fixture(), 0);
  assert.equal(parsed.utimeSince, 100);
  assert.equal(parsed.utimeUntil, 200);
  assert.equal(parsed.total, 1);
  assert.equal(parsed.main, 1);
  assert.equal(parsed.totalWeight, "100");
  assert.equal(parsed.validators.length, 1);
  assert.equal(parsed.validators[0].weight, "100");
  assert.equal(parsed.validators[0].publicKeyHex, "11".repeat(32));
  assert.equal(parsed.validators[0].idHex.length, 64);
  assert.equal(parsed.authenticated, false);
});

test("rejects unsupported validator-set constructors", async () => {
  const boc = fixture();
  const data = boc.cells[0].data.slice();
  data[0] = 0x11;
  boc.cells[0] = { ...boc.cells[0], data };
  await assert.rejects(() => parseTONValidatorSetConfigCell(boc, 0),
    (error) => error?.code === "unsupported_validator_set_constructor");
});

test("rejects aggregate validator weight mismatch", async () => {
  await assert.rejects(() => parseTONValidatorSetConfigCell(fixture({ totalWeight: 99n }), 0),
    (error) => error?.code === "validator_total_weight_mismatch");
});

test("rejects malformed validator descriptor tags", async () => {
  await assert.rejects(() => parseTONValidatorSetConfigCell(fixture({ descriptorTag: 0x52 }), 0),
    (error) => error?.code === "invalid_validator_descriptor_tag");
});
