import { decodeSingleRootProofBOC } from "./ton-boc.js";

function fail(code) { throw new Error("TON_CONFIG_PARAMS_" + code); }

class CellReader {
  constructor(boc, cellIndex) {
    this.boc = boc;
    this.cell = boc.cells[cellIndex];
    if (!this.cell) fail("CELL_MISSING");
    this.bitOffset = 0;
    this.refOffset = 0;
  }
  readBit() {
    if (this.bitOffset >= this.cell.bitLength) fail("CELL_BITS_EXHAUSTED");
    const byte = this.cell.data[this.bitOffset >>> 3];
    const bit = (byte >>> (7 - (this.bitOffset & 7))) & 1;
    this.bitOffset += 1;
    return bit;
  }
  readUint(width) {
    if (!Number.isInteger(width) || width < 0 || width > 64 ||
        this.bitOffset + width > this.cell.bitLength) fail("INVALID_UINT_WIDTH");
    let value = 0n;
    for (let i = 0; i < width; i += 1) value = (value << 1n) | BigInt(this.readBit());
    return value;
  }
  readRef() {
    if (this.refOffset >= this.cell.refs.length) fail("CELL_REFS_EXHAUSTED");
    return this.cell.refs[this.refOffset++];
  }
  get remainingBits() { return this.cell.bitLength - this.bitOffset; }
  get remainingRefs() { return this.cell.refs.length - this.refOffset; }
}

function labelWidth(maxBits) {
  return Math.ceil(Math.log2(maxBits + 1));
}

function readLabel(reader, maxBits) {
  const first = reader.readBit();
  if (first === 0) {
    let length = 0;
    while (reader.readBit() === 1) {
      length += 1;
      if (length > maxBits) fail("LABEL_TOO_LONG");
    }
    const value = reader.readUint(length);
    return { length, value };
  }
  const second = reader.readBit();
  const width = labelWidth(maxBits);
  if (second === 0) {
    const length = Number(reader.readUint(width));
    if (length > maxBits) fail("LABEL_TOO_LONG");
    return { length, value: reader.readUint(length) };
  }
  const bit = reader.readBit();
  const length = Number(reader.readUint(width));
  if (length > maxBits) fail("LABEL_TOO_LONG");
  return { length, value: bit === 1 && length > 0 ? (1n << BigInt(length)) - 1n : 0n };
}

export function findTONConfigParamCell(boc, rootIndex, paramId, isHashmapE = false) {
  if (!boc || !Array.isArray(boc.cells) || !Number.isInteger(rootIndex) ||
      !Number.isInteger(paramId) || paramId < 0 || paramId > 0xffffffff) fail("INVALID_LOOKUP");
  const target = BigInt(paramId);
  let cellIndex = rootIndex;
  if (isHashmapE) {
    const wrapper = new CellReader(boc, rootIndex);
    const present = wrapper.readBit() === 1;
    if (!present) return null;
    cellIndex = wrapper.readRef();
    if (wrapper.remainingBits !== 0 || wrapper.remainingRefs !== 0) fail("INVALID_HASHMAP_E_ROOT");
  }
  let remaining = 32;
  let key = target;
  for (let depth = 0; depth <= 32; depth += 1) {
    const reader = new CellReader(boc, cellIndex);
    const label = readLabel(reader, remaining);
    if (label.length > remaining) fail("LABEL_OVERFLOW");
    const shift = BigInt(remaining - label.length);
    const expectedPrefix = shift === 0n ? key : key >> shift;
    if (label.value !== expectedPrefix) return null;
    remaining -= label.length;
    if (remaining === 0) {
      if (reader.remainingRefs !== 1) fail("INVALID_CONFIG_VALUE_REFS");
      return reader.readRef();
    }
    if (reader.remainingRefs !== 2) fail("INVALID_CONFIG_FORK_REFS");
    const left = reader.readRef();
    const right = reader.readRef();
    const branchBit = Number((key >> BigInt(remaining - 1)) & 1n);
    cellIndex = branchBit === 0 ? left : right;
    key &= (1n << BigInt(remaining - 1)) - 1n;
    remaining -= 1;
  }
  fail("DICTIONARY_DEPTH_EXCEEDED");
}

export function decodeTONConfigParam(encodedBOC, paramId) {
  const boc = decodeSingleRootProofBOC(encodedBOC);
  const rootIndex = findTONConfigParamCell(boc, boc.rootIndex, paramId, false);
  if (rootIndex === null) fail("PARAMETER_ABSENT:" + paramId);
  return Object.freeze({ boc, rootIndex, paramId });
}

export function parseTONCatchainConfigCell(boc, rootIndex) {
  const reader = new CellReader(boc, rootIndex);
  const magic = Number(reader.readUint(8));
  let flags = 0;
  let shuffleMcValidators = false;
  if (magic === 0xc1) {
    // CatchainConfigV1 has no shuffle flag.
  } else if (magic === 0xc2) {
    flags = Number(reader.readUint(7));
    shuffleMcValidators = reader.readBit() === 1;
  } else {
    fail("CATCHAIN_CONFIG_MAGIC");
  }
  const mcCatchainLifetime = Number(reader.readUint(32));
  const shardCatchainLifetime = Number(reader.readUint(32));
  const shardValidatorsLifetime = Number(reader.readUint(32));
  const shardValidatorsNum = Number(reader.readUint(32));
  if (reader.remainingBits !== 0 || reader.remainingRefs !== 0 ||
      mcCatchainLifetime <= 0 || shardCatchainLifetime <= 0 ||
      shardValidatorsLifetime <= 0 || shardValidatorsNum <= 0) {
    fail("CATCHAIN_CONFIG_INVALID");
  }
  return Object.freeze({
    version: magic === 0xc1 ? 1 : 2,
    flags,
    shuffleMcValidators,
    mcCatchainLifetime,
    shardCatchainLifetime,
    shardValidatorsLifetime,
    shardValidatorsNum
  });
}
