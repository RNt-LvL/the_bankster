import test from "node:test";
import assert from "node:assert/strict";
import {
  TONSignatureError,
  tonBlockSignatureMessage,
  tonValidatorNodeId,
  verifyWeightedValidatorSignatures
} from "../tgcloud/lib/ton-validator-signatures.js";

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function makeValidator(weight) {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const publicKeyHex = hex(raw);
  return {
    pair,
    record: {
      idHex: await tonValidatorNodeId(publicKeyHex),
      publicKeyHex,
      weight: String(weight)
    }
  };
}

async function sign(pair, message) {
  return hex(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, pair.privateKey, message)));
}

test("builds the canonical 68-byte TON block-signature payload", () => {
  const message = tonBlockSignatureMessage("11".repeat(32), "22".repeat(32));
  assert.equal(message.length, 68);
  assert.deepEqual(Array.from(message.slice(0, 4)), [0x70, 0x6e, 0x0b, 0xc5]);
  assert.equal(hex(message.slice(4, 36)), "11".repeat(32));
  assert.equal(hex(message.slice(36)), "22".repeat(32));
  assert.throws(() => tonBlockSignatureMessage("bad", "22".repeat(32)),
    (error) => error.code === "invalid_block_hash");
});

test("derives node_id_short from TL constructor and public key", async () => {
  const validator = await makeValidator(1);
  assert.match(validator.record.idHex, /^[0-9a-f]{64}$/);
  assert.equal(await tonValidatorNodeId(validator.record.publicKeyHex), validator.record.idHex);
  assert.notEqual(await tonValidatorNodeId("ff".repeat(32)), validator.record.idHex);
});

test("accepts a valid strict supermajority of weighted Ed25519 signatures", async () => {
  const a = await makeValidator(5);
  const b = await makeValidator(3);
  const c = await makeValidator(2);
  const message = new TextEncoder().encode("bankster-ton-masterchain-block");
  const signatures = [
    { validatorIdHex: a.record.idHex, signatureHex: await sign(a.pair, message) },
    { validatorIdHex: b.record.idHex, signatureHex: await sign(b.pair, message) }
  ];
  const result = await verifyWeightedValidatorSignatures(
    message, [a.record, b.record, c.record], signatures
  );
  assert.equal(result.valid, true);
  assert.equal(result.signedWeight, "8");
  assert.equal(result.totalWeight, "10");
});

test("rejects exactly two-thirds and less than two-thirds", async () => {
  const a = await makeValidator(2);
  const b = await makeValidator(1);
  const message = new TextEncoder().encode("ton-block");
  const exactlyTwoThirds = [
    { validatorIdHex: a.record.idHex, signatureHex: await sign(a.pair, message) }
  ];
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [a.record, b.record], exactlyTwoThirds),
    (error) => error instanceof TONSignatureError && error.code === "insufficient_validator_weight"
  );
  const belowTwoThirds = [
    { validatorIdHex: b.record.idHex, signatureHex: await sign(b.pair, message) }
  ];
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [a.record, b.record], belowTwoThirds),
    (error) => error instanceof TONSignatureError && error.code === "insufficient_validator_weight"
  );
});

test("rejects duplicate IDs, unknown signers, duplicate signatures and tampering", async () => {
  const a = await makeValidator(2);
  const b = await makeValidator(1);
  const message = new TextEncoder().encode("ton-block");
  const sigA = { validatorIdHex: a.record.idHex, signatureHex: await sign(a.pair, message) };
  const sigB = { validatorIdHex: b.record.idHex, signatureHex: await sign(b.pair, message) };

  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [a.record, { ...a.record }], [sigA]),
    (error) => error.code === "duplicate_validator"
  );
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [a.record, b.record], [
      sigA, { validatorIdHex: "ff".repeat(32), signatureHex: sigB.signatureHex }
    ]),
    (error) => error.code === "unknown_signer"
  );
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [a.record, b.record], [sigA, sigA]),
    (error) => error.code === "duplicate_signature"
  );
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [a.record, b.record], [
      { ...sigA, signatureHex: "00".repeat(64) }, sigB
    ]),
    (error) => error.code === "invalid_validator_signature"
  );
});

test("rejects mismatched validator IDs, malformed keys and invalid inputs", async () => {
  const a = await makeValidator(1);
  const message = new TextEncoder().encode("ton-block");
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [
      { ...a.record, idHex: "ff".repeat(32) }
    ], [{ validatorIdHex: a.record.idHex, signatureHex: "00".repeat(64) }]),
    (error) => error.code === "validator_id_mismatch"
  );
  await assert.rejects(
    verifyWeightedValidatorSignatures(new Uint8Array(), [a.record], []),
    (error) => error.code === "empty_signed_message"
  );
  await assert.rejects(
    verifyWeightedValidatorSignatures(message, [{ ...a.record, weight: "0" }], [
      { validatorIdHex: a.record.idHex, signatureHex: "00".repeat(64) }
    ]),
    (error) => error.code === "invalid_validator_weight"
  );
});
