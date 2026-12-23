/**
 * Pure-JavaScript TON masterchain signature primitives for Telegram Serverless.
 *
 * Uses only Web Crypto (no npm packages or Node APIs). This module validates
 * signatures against a caller-supplied validator set. It does NOT authenticate
 * that set, parse ConfigParam 28/34, verify key-block transitions, or establish
 * masterchain continuity. The validator set must already be authenticated by
 * a separate trust layer before it is supplied here.
 */

const BLOCK_SIGNATURE_TAG = Uint8Array.of(0x70, 0x6e, 0x0b, 0xc5);
const ED25519_KEY_TAG = Uint8Array.of(0x48, 0x13, 0xb4, 0xc6);
const HEX_32 = /^[0-9a-f]{64}$/i;
const MAX_U64 = (1n << 64n) - 1n;
const MAX_VALIDATORS = 4096;

export class TONSignatureError extends Error {
  constructor(code) {
    super(code);
    this.name = "TONSignatureError";
    this.code = code;
  }
}

function fail(code) {
  throw new TONSignatureError(code);
}

function decodeHex(value, expectedBytes, code) {
  if (typeof value !== "string" ||
      value.length !== expectedBytes * 2 ||
      !new RegExp("^[0-9a-f]{" + (expectedBytes * 2) + "}$", "i").test(value)) {
    fail(code);
  }
  const bytes = new Uint8Array(expectedBytes);
  for (let i = 0; i < expectedBytes; i += 1) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function concatBytes(...parts) {
  const size = parts.reduce((total, part) => total + part.length, 0);
  const output = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

function parseWeight(value) {
  if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/.test(value)) {
    fail("invalid_validator_weight");
  }
  const weight = BigInt(value);
  if (weight <= 0n || weight > MAX_U64) fail("invalid_validator_weight");
  return weight;
}

function decodeSignatureHex(value) {
  return decodeHex(value, 64, "invalid_signature_encoding");
}

/** Canonical TON block-signature payload: tag || root_hash || file_hash. */
export function tonBlockSignatureMessage(rootHashHex, fileHashHex) {
  const rootHash = decodeHex(rootHashHex, 32, "invalid_block_hash");
  const fileHash = decodeHex(fileHashHex, 32, "invalid_block_hash");
  return concatBytes(BLOCK_SIGNATURE_TAG, rootHash, fileHash);
}

/** TON node_id_short = SHA256(TL pub.ed25519 constructor || 32-byte key). */
export async function tonValidatorNodeId(publicKeyHex) {
  const publicKey = decodeHex(publicKeyHex, 32, "invalid_validator_public_key");
  const digest = await crypto.subtle.digest("SHA-256", concatBytes(ED25519_KEY_TAG, publicKey));
  return toHex(new Uint8Array(digest));
}

/**
 * Verify signatures and require signed weight * 3 > total weight * 2.
 * Validator records are { idHex, publicKeyHex, weight }.
 * Signature records are { validatorIdHex, signatureHex }.
 */
export async function verifyWeightedValidatorSignatures(message, validators, signatures) {
  if (!(message instanceof Uint8Array) || message.length === 0) fail("empty_signed_message");
  if (!Array.isArray(validators) || validators.length === 0 ||
      validators.length > MAX_VALIDATORS || !Array.isArray(signatures) ||
      signatures.length === 0 || signatures.length > validators.length) {
    fail("invalid_validator_set");
  }

  const byId = new Map();
  let totalWeight = 0n;
  for (const validator of validators) {
    if (!validator || typeof validator !== "object") fail("invalid_validator_set");
    const idHex = (validator.idHex ?? "").toLowerCase();
    const publicKey = decodeHex(validator.publicKeyHex, 32, "invalid_validator_public_key");
    decodeHex(idHex, 32, "invalid_validator_id");
    const weight = parseWeight(validator.weight);
    if (byId.has(idHex)) fail("duplicate_validator");
    const derivedId = await tonValidatorNodeId(validator.publicKeyHex);
    if (derivedId !== idHex) fail("validator_id_mismatch");
    byId.set(idHex, { publicKey, weight });
    totalWeight += weight;
    if (totalWeight > MAX_U64) fail("invalid_validator_set");
  }

  const seen = new Set();
  let signedWeight = 0n;
  for (const signature of signatures) {
    if (!signature || typeof signature !== "object") fail("invalid_signature");
    const validatorIdHex = (signature.validatorIdHex ?? "").toLowerCase();
    decodeHex(validatorIdHex, 32, "invalid_validator_id");
    if (seen.has(validatorIdHex)) fail("duplicate_signature");
    seen.add(validatorIdHex);
    const validator = byId.get(validatorIdHex);
    if (!validator) fail("unknown_signer");

    const signatureBytes = decodeSignatureHex(signature.signatureHex);
    let key;
    try {
      key = await crypto.subtle.importKey(
        "raw",
        validator.publicKey,
        { name: "Ed25519" },
        false,
        ["verify"]
      );
    } catch {
      fail("ed25519_unavailable");
    }
    let valid = false;
    try {
      valid = await crypto.subtle.verify({ name: "Ed25519" }, key, signatureBytes, message);
    } catch {
      fail("ed25519_verification_failed");
    }
    if (!valid) fail("invalid_validator_signature");
    signedWeight += validator.weight;
  }

  if (signedWeight * 3n <= totalWeight * 2n) fail("insufficient_validator_weight");
  return Object.freeze({
    valid: true,
    signedWeight: signedWeight.toString(),
    totalWeight: totalWeight.toString(),
    threshold: "strictly-greater-than-two-thirds"
  });
}
