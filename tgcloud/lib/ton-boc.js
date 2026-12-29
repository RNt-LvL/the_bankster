/**
 * Bounded standard TON Bag-of-Cells decoder for Telegram Serverless.
 * Transport parsing only: it does not calculate cell hashes or authenticate
 * Merkle proofs. Use only with a separately authenticated proof verifier.
 */
export const MAX_PROOF_BOC_BYTES = 1 << 20;
export const MAX_PROOF_CELLS = 4096;

export class TONBOCError extends Error {
  constructor(code) { super(code); this.name = "TONBOCError"; this.code = code; }
}
function fail(code) { throw new TONBOCError(code); }

function decodeBase64Strict(value) {
  if (typeof value !== "string" || value.length === 0) fail("empty_boc");
  if (value.length > Math.ceil(MAX_PROOF_BOC_BYTES / 3) * 4 + 4) fail("boc_too_large");
  if (value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    fail("invalid_boc_base64");
  }
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  if ((padding === 2 && (alphabet.indexOf(value[value.length - 3]) & 15) !== 0) ||
      (padding === 1 && (alphabet.indexOf(value[value.length - 2]) & 3) !== 0)) {
    fail("invalid_boc_base64");
  }
  const outputLength = (value.length / 4) * 3 - padding;
  if (outputLength > MAX_PROOF_BOC_BYTES) fail("boc_too_large");
  const output = new Uint8Array(outputLength);
  let offset = 0;
  for (let i = 0; i < value.length; i += 4) {
    const a = alphabet.indexOf(value[i]);
    const b = alphabet.indexOf(value[i + 1]);
    const c = value[i + 2] === "=" ? 0 : alphabet.indexOf(value[i + 2]);
    const d = value[i + 3] === "=" ? 0 : alphabet.indexOf(value[i + 3]);
    const packed = (a << 18) | (b << 12) | (c << 6) | d;
    if (offset < outputLength) output[offset++] = (packed >>> 16) & 255;
    if (offset < outputLength) output[offset++] = (packed >>> 8) & 255;
    if (offset < outputLength) output[offset++] = packed & 255;
  }
  return output;
}
function readUint(bytes, state, width, end) {
  if (!Number.isInteger(width) || width < 1 || width > 8 || state.offset + width > end) fail("truncated_boc");
  let value = 0;
  for (let i = 0; i < width; i += 1) {
    value = value * 256 + bytes[state.offset++];
    if (!Number.isSafeInteger(value)) fail("boc_integer_overflow");
  }
  return value;
}
function crc32c(bytes, end) {
  let crc = 0xffffffff;
  for (let i = 0; i < end; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function trailingZeroBits(byte) {
  let count = 0;
  while (count < 8 && ((byte >>> count) & 1) === 0) count += 1;
  return count;
}

/** Decode a base64 TON BOC with exactly one root and bounded cell count/size. */
export function decodeTONBase64Strict(encoded) {
  return decodeBase64Strict(encoded);
}

export function decodeSingleRootProofBOC(encodedBOC, options = {}) {
  const maxCells = options.maxCells ?? MAX_PROOF_CELLS;
  const bytes = decodeBase64Strict(encodedBOC);
  if (bytes.length > MAX_PROOF_BOC_BYTES) fail("boc_too_large");
  if (bytes.length < 11) fail("truncated_boc");
  const magic = [0xb5, 0xee, 0x9c, 0x72];
  for (let i = 0; i < 4; i += 1) if (bytes[i] !== magic[i]) fail("invalid_boc_magic");

  const state = { offset: 4 };
  const flags = bytes[state.offset++];
  const hasIndex = (flags & 0x80) !== 0;
  const hasCRC32C = (flags & 0x40) !== 0;
  const hasCacheBits = (flags & 0x20) !== 0;
  const reservedFlags = (flags >>> 3) & 0x03;
  const sizeBytes = flags & 0x07;
  const offsetBytes = bytes[state.offset++];
  if (hasCacheBits || reservedFlags !== 0 || sizeBytes < 1 || sizeBytes > 4 ||
      offsetBytes < 1 || offsetBytes > 8) fail("unsupported_boc_flags");

  const dataEnd = bytes.length - (hasCRC32C ? 4 : 0);
  if (dataEnd < state.offset) fail("truncated_boc");
  const cellsCount = readUint(bytes, state, sizeBytes, dataEnd);
  const rootsCount = readUint(bytes, state, sizeBytes, dataEnd);
  const absentCount = readUint(bytes, state, sizeBytes, dataEnd);
  const totalCellsSize = readUint(bytes, state, offsetBytes, dataEnd);
  if (cellsCount < 1 || cellsCount > maxCells || rootsCount !== 1 ||
      absentCount !== 0 || totalCellsSize < 1 || totalCellsSize > MAX_PROOF_BOC_BYTES) {
    fail("invalid_boc_counts");
  }
  const rootIndex = readUint(bytes, state, sizeBytes, dataEnd);
  if (rootIndex >= cellsCount) fail("invalid_boc_root");

  if (hasIndex) {
    const indexBytes = cellsCount * offsetBytes;
    if (state.offset + indexBytes > dataEnd) fail("truncated_boc_index");
    let previous = -1;
    for (let i = 0; i < cellsCount; i += 1) {
      const current = readUint(bytes, state, offsetBytes, dataEnd);
      if (current < previous || current > totalCellsSize) fail("invalid_boc_index");
      previous = current;
    }
  }

  const cellsStart = state.offset;
  const cellsEnd = cellsStart + totalCellsSize;
  if (cellsEnd > dataEnd || cellsEnd !== dataEnd) fail("invalid_boc_size");
  const cells = [];
  for (let index = 0; index < cellsCount; index += 1) {
    if (state.offset + 2 > cellsEnd) fail("truncated_boc_cell");
    const d1 = bytes[state.offset++];
    const d2 = bytes[state.offset++];
    const refsCount = d1 & 0x07;
    const exotic = (d1 & 0x08) !== 0;
    const levelMask = d1 >>> 5;
    if (refsCount > 4 || levelMask > 7) fail("invalid_boc_cell_descriptor");

    const dataBytes = (d2 + 1) >>> 1;
    if (state.offset + dataBytes > cellsEnd) fail("truncated_boc_cell_data");
    const data = bytes.slice(state.offset, state.offset + dataBytes);
    state.offset += dataBytes;
    let bitLength = (d2 >>> 1) * 8;
    if ((d2 & 1) !== 0) {
      if (dataBytes === 0 || data[dataBytes - 1] === 0) fail("invalid_boc_topup");
      bitLength += 7 - trailingZeroBits(data[dataBytes - 1]);
    }

    const refs = [];
    for (let ref = 0; ref < refsCount; ref += 1) refs.push(readUint(bytes, state, sizeBytes, cellsEnd));
    if (exotic && (bitLength < 8 || ![1, 2, 3, 4].includes(data[0]))) fail("invalid_boc_exotic_cell");
    cells.push(Object.freeze({ index, bitLength, data, refs: Object.freeze(refs), exotic, levelMask }));
  }
  if (state.offset !== cellsEnd) fail("invalid_boc_cell_data_size");
  for (const cell of cells) {
    for (const ref of cell.refs) if (ref <= cell.index || ref >= cellsCount) fail("invalid_boc_reference");
  }

  if (hasCRC32C) {
    const expected = (bytes[dataEnd] | (bytes[dataEnd + 1] << 8) |
      (bytes[dataEnd + 2] << 16) | (bytes[dataEnd + 3] << 24)) >>> 0;
    if (crc32c(bytes, dataEnd) !== expected) fail("invalid_boc_crc32c");
  }
  return Object.freeze({ rootIndex, root: cells[rootIndex], cells: Object.freeze(cells) });
}
