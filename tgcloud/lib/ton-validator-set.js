import { tonValidatorNodeId } from "./ton-validator-signatures.js";

const MAX_VALIDATORS = 4096;
const MAX_U64 = (1n << 64n) - 1n;

export class TONValidatorSetError extends Error {
  constructor(code) { super(code); this.name = "TONValidatorSetError"; this.code = code; }
}
function fail(code) { throw new TONValidatorSetError(code); }
function cellAt(boc, index) {
  const cell = boc?.cells?.[index];
  if (!cell || cell.exotic || !(cell.data instanceof Uint8Array) ||
      !Number.isInteger(cell.bitLength) || cell.bitLength < 0 ||
      !Array.isArray(cell.refs) || cell.refs.length > 4) fail("invalid_validator_cell");
  return cell;
}
function bit(cell, offset) {
  if (!Number.isInteger(offset) || offset < 0 || offset >= cell.bitLength) fail("validator_cell_truncated");
  return ((cell.data[offset >>> 3] >>> (7 - (offset & 7))) & 1) === 1;
}
function uint(cell, state, width) {
  if (!Number.isInteger(width) || width < 0 || width > 64 || state.offset + width > cell.bitLength) fail("validator_cell_truncated");
  let value = 0n;
  for (let i = 0; i < width; i += 1) {
    value = (value << 1n) | (bit(cell, state.offset) ? 1n : 0n);
    state.offset += 1;
  }
  return value;
}
function number(cell, state, width) {
  const value = uint(cell, state, width);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail("validator_integer_overflow");
  return Number(value);
}
function bitLengthForMax(max) {
  return max === 0 ? 0 : Math.ceil(Math.log2(max + 1));
}
function readLabel(cell, state, maxLength) {
  const first = number(cell, state, 1);
  let length = 0;
  let value = 0n;
  if (first === 0) {
    while (true) {
      if (state.offset >= cell.bitLength) fail("validator_label_truncated");
      const next = number(cell, state, 1);
      if (next === 1) break;
      length += 1;
      if (length > maxLength) fail("validator_label_too_long");
    }
    for (let i = 0; i < length; i += 1) value = (value << 1n) | BigInt(number(cell, state, 1));
  } else {
    const second = number(cell, state, 1);
    const width = bitLengthForMax(maxLength);
    if (second === 0) {
      length = number(cell, state, width);
      if (length > maxLength) fail("validator_label_too_long");
      value = uint(cell, state, length);
    } else {
      const repeatedBit = number(cell, state, 1);
      length = number(cell, state, width);
      if (length > maxLength) fail("validator_label_too_long");
      value = repeatedBit === 0 ? 0n : (1n << BigInt(length)) - 1n;
    }
  }
  return { length, value };
}
function bytes(cell, state, bitCount) {
  if (bitCount % 8 !== 0 || state.offset + bitCount > cell.bitLength) fail("invalid_validator_byte_field");
  const out = new Uint8Array(bitCount / 8);
  for (let i = 0; i < out.length; i += 1) out[i] = number(cell, state, 8);
  return out;
}
function parseValidatorValue(cell, prefix, keyLength) {
  if (cell.refs.length !== 0) fail("validator_descriptor_refs_not_allowed");
  const state = { offset: 0 };
  const tag = number(cell, state, 8);
  if (tag !== 0x53 && tag !== 0x73) fail("invalid_validator_descriptor_tag");
  const constructor = number(cell, state, 32);
  if (constructor !== 0x8e81278a) fail("invalid_validator_public_key_constructor");
  const publicKey = bytes(cell, state, 256);
  const weight = uint(cell, state, 64);
  if (weight === 0n || weight > MAX_U64) fail("invalid_validator_weight");
  if (tag === 0x73) bytes(cell, state, 256);
  if (state.offset !== cell.bitLength) fail("validator_descriptor_trailing_bits");
  if (keyLength !== 16 || prefix > 0xffffn) fail("invalid_validator_dictionary_key");
  return { index: Number(prefix), publicKey, weight };
}
function walkDictionary(boc, cellIndex, remainingBits, prefix, output, budget) {
  budget.visited += 1;
  if (budget.visited > MAX_VALIDATORS * 2) fail("validator_dictionary_too_large");
  const cell = cellAt(boc, cellIndex);
  const state = { offset: 0 };
  const label = readLabel(cell, state, remainingBits);
  const nextPrefix = (prefix << BigInt(label.length)) | label.value;
  const remaining = remainingBits - label.length;
  if (remaining < 0) fail("invalid_validator_dictionary_label");
  if (remaining === 0) {
    const valueCell = {
      ...cell,
      data: cell.data,
      bitLength: cell.bitLength - state.offset,
      refs: cell.refs,
      exotic: false,
      levelMask: cell.levelMask
    };
    const valueState = { offset: state.offset };
    const tag = number(cell, valueState, 8);
    const constructor = number(cell, valueState, 32);
    if (tag !== 0x53 && tag !== 0x73) fail("invalid_validator_descriptor_tag");
    if (constructor !== 0x8e81278a) fail("invalid_validator_public_key_constructor");
    const publicKey = bytes(cell, valueState, 256);
    const weight = uint(cell, valueState, 64);
    if (weight === 0n || weight > MAX_U64) fail("invalid_validator_weight");
    if (tag === 0x73) bytes(cell, valueState, 256);
    if (valueState.offset !== cell.bitLength || cell.refs.length !== 0) fail("validator_descriptor_trailing_data");
    output.push({ index: Number(nextPrefix), publicKey, weight });
    if (output.length > MAX_VALIDATORS) fail("validator_dictionary_too_large");
    return;
  }
  if (state.offset !== cell.bitLength || cell.refs.length !== 2) fail("invalid_validator_dictionary_fork");
  walkDictionary(boc, cell.refs[0], remaining - 1, nextPrefix << 1n, output, budget);
  walkDictionary(boc, cell.refs[1], remaining - 1, (nextPrefix << 1n) | 1n, output, budget);
}

/**
 * Parse validators_ext#12 from a BOC cell that has already been extracted from
 * an independently authenticated masterchain state. This parser does not
 * authenticate the containing block, state proof, or key-block lineage.
 */
export async function parseTONValidatorSetConfigCell(decodedBOC, configCellIndex) {
  const config = cellAt(decodedBOC, configCellIndex);
  const state = { offset: 0 };
  const constructor = number(config, state, 8);
  if (constructor !== 0x12) fail("unsupported_validator_set_constructor");
  const utimeSince = number(config, state, 32);
  const utimeUntil = number(config, state, 32);
  const total = number(config, state, 16);
  const main = number(config, state, 16);
  const totalWeight = uint(config, state, 64);
  if (utimeSince >= utimeUntil || total < 1 || total > MAX_VALIDATORS || main < 1 || main > total ||
      totalWeight === 0n || number(config, state, 1) !== 1 || config.refs.length !== 1 ||
      state.offset !== config.bitLength) fail("invalid_validator_set_header");

  const entries = [];
  walkDictionary(decodedBOC, config.refs[0], 16, 0n, entries, { visited: 0 });
  entries.sort((a, b) => a.index - b.index);
  if (entries.length !== total) fail("validator_dictionary_count_mismatch");

  let aggregateWeight = 0n;
  const validators = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.index !== i) fail("validator_dictionary_indices_not_contiguous");
    aggregateWeight += entry.weight;
    if (aggregateWeight > MAX_U64) fail("validator_weight_overflow");
    const publicKeyHex = Array.from(entry.publicKey, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const idHex = await tonValidatorNodeId(publicKeyHex);
    validators.push(Object.freeze({ idHex, publicKeyHex, weight: entry.weight.toString() }));
  }
  if (aggregateWeight !== totalWeight) fail("validator_total_weight_mismatch");
  return Object.freeze({
    utimeSince, utimeUntil, total, main, totalWeight: totalWeight.toString(),
    validators: Object.freeze(validators),
    authenticated: false
  });
}
