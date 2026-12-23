import { decodeSingleRootProofBOC } from "./ton-boc.js";

const MAX_CELL_DEPTH = 1024;
const MAX_CELL_BITS = 1023;
const HASH_BYTES = 32;

export class TONCellHashError extends Error {
  constructor(code) { super(code); this.name = "TONCellHashError"; this.code = code; }
}
function fail(code) { throw new TONCellHashError(code); }
function popcount(value) {
  let n = value;
  n = n - ((n >>> 1) & 0x55);
  n = (n & 0x33) + ((n >>> 2) & 0x33);
  return (n + (n >>> 4)) & 0x0f;
}
function maskLevel(mask) { return mask === 0 ? 0 : 32 - Math.clz32(mask); }
function maskApply(mask, level) {
  return mask & ((1 << level) - 1);
}
function maskIndex(mask, level) { return popcount(maskApply(mask, level)); }
function maskSignificant(mask, level) {
  return level === 0 || ((mask >>> (level - 1)) & 1) !== 0;
}
function readUint(bytes, offset, width) {
  if (!Number.isInteger(offset) || !Number.isInteger(width) || width < 1 || width > 4 || offset < 0 || offset + width > bytes.length) {
    fail("cell_data_truncated");
  }
  let value = 0;
  for (let i = 0; i < width; i += 1) value = value * 256 + bytes[offset + i];
  return value;
}
function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function fromHex(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/i.test(value)) fail("invalid_trusted_root_hash");
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return out;
}
function equalBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}
function concat(parts) {
  const size = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}
function paddedBits(data, bitLength) {
  const byteLength = Math.ceil(bitLength / 8);
  const out = data.slice(0, byteLength);
  if (bitLength % 8 !== 0 && byteLength > 0) {
    const used = bitLength % 8;
    const mask = (0xff << (8 - used)) & 0xff;
    out[byteLength - 1] = (out[byteLength - 1] & mask) | (1 << (7 - used));
  }
  return out;
}
function parsePruned(cell) {
  const { data, bitLength, refs } = cell;
  if (refs.length !== 0 || bitLength < 16 || data[0] !== 1) fail("invalid_pruned_branch");
  const mask = data[1];
  const level = maskLevel(mask);
  if (mask < 1 || level < 1 || level > 3 || ![1, 3, 7].includes(mask)) fail("invalid_pruned_mask");
  const count = popcount(mask);
  const expectedBits = 16 + count * (256 + 16);
  if (bitLength !== expectedBits) fail("invalid_pruned_branch_size");
  const hashes = [];
  const depths = [];
  let offset = 2;
  for (let i = 0; i < count; i += 1) { hashes.push(data.slice(offset, offset + 32)); offset += 32; }
  for (let i = 0; i < count; i += 1) { depths.push(readUint(data, offset, 2)); offset += 2; }
  if (depths.some((depth) => depth > MAX_CELL_DEPTH)) fail("cell_depth_exceeded");
  return { mask, hashes, depths };
}
function parseMerkleProof(cell, child) {
  if (cell.refs.length !== 1 || cell.bitLength !== 280 || cell.data[0] !== 3) fail("invalid_merkle_proof_cell");
  const proofHash = cell.data.slice(1, 33);
  const proofDepth = readUint(cell.data, 33, 2);
  if (!equalBytes(proofHash, child.hashes[0]) || proofDepth !== child.depths[0]) fail("merkle_proof_reference_mismatch");
}
function parseMerkleUpdate(cell, children) {
  if (cell.refs.length !== 2 || cell.bitLength !== 552 || cell.data[0] !== 4) fail("invalid_merkle_update_cell");
  const hashA = cell.data.slice(1, 33);
  const hashB = cell.data.slice(33, 65);
  const depthA = readUint(cell.data, 65, 2);
  const depthB = readUint(cell.data, 67, 2);
  if (!equalBytes(hashA, children[0].hashes[0]) || depthA !== children[0].depths[0] ||
      !equalBytes(hashB, children[1].hashes[0]) || depthB !== children[1].depths[0]) {
    fail("merkle_update_reference_mismatch");
  }
}
function getChildLevel(type, level) {
  return type === 3 || type === 4 ? level + 1 : level;
}
function depthAt(node, level) {
  return node.depths[Math.min(3, level)];
}
function hashAt(node, level) {
  return node.hashes[Math.min(3, level)];
}

/**
 * Recomputes TON cell representation hashes/depths from decoded BOC data.
 * This follows the level-mask and exotic-cell rules; serialized hashes are never trusted.
 */
export async function computeTONBOCCellHashes(decodedBOC, options = {}) {
  const maxCells = options.maxCells ?? 4096;
  if (!decodedBOC || !Array.isArray(decodedBOC.cells) || decodedBOC.cells.length < 1 ||
      decodedBOC.cells.length > maxCells || !Number.isInteger(decodedBOC.rootIndex) ||
      decodedBOC.rootIndex < 0 || decodedBOC.rootIndex >= decodedBOC.cells.length) {
    fail("invalid_decoded_boc");
  }
  const resolved = new Array(decodedBOC.cells.length);
  for (let index = decodedBOC.cells.length - 1; index >= 0; index -= 1) {
    const cell = decodedBOC.cells[index];
    if (!cell || !Array.isArray(cell.refs) || cell.refs.length > 4 ||
        !(cell.data instanceof Uint8Array) || !Number.isInteger(cell.bitLength) ||
        cell.bitLength < 0 || cell.bitLength > MAX_CELL_BITS) fail("invalid_cell");
    const children = cell.refs.map((ref) => {
      if (!Number.isInteger(ref) || ref <= index || ref >= resolved.length || !resolved[ref]) fail("invalid_cell_reference");
      return resolved[ref];
    });
    const exoticType = cell.exotic ? cell.data[0] : -1;
    let mask = 0;
    let pruned = null;
    if (exoticType === -1) {
      for (const child of children) mask |= child.mask;
    } else if (exoticType === 1) {
      pruned = parsePruned(cell);
      mask = pruned.mask;
    } else if (exoticType === 2) {
      if (cell.refs.length !== 0 || cell.bitLength !== 264 || cell.data[0] !== 2) fail("invalid_library_cell");
      mask = 0;
    } else if (exoticType === 3) {
      if (children.length !== 1) fail("invalid_merkle_proof_cell");
      parseMerkleProof(cell, children[0]);
      mask = children[0].mask >>> 1;
    } else if (exoticType === 4) {
      if (children.length !== 2) fail("invalid_merkle_update_cell");
      parseMerkleUpdate(cell, children);
      mask = (children[0].mask | children[1].mask) >>> 1;
    } else {
      fail("unsupported_exotic_cell");
    }
    if (mask !== cell.levelMask) fail("cell_level_mask_mismatch");

    const level = maskLevel(mask);
    const totalHashCount = popcount(mask) + 1;
    const computedCount = exoticType === 1 ? 1 : totalHashCount;
    const hashOffset = totalHashCount - computedCount;
    const computedHashes = [];
    const computedDepths = [];
    let hashIndex = 0;
    for (let levelIndex = 0; levelIndex <= level; levelIndex += 1) {
      if (!maskSignificant(mask, levelIndex)) continue;
      if (hashIndex < hashOffset) { hashIndex += 1; continue; }

      let currentBits;
      if (hashIndex === hashOffset) {
        if (levelIndex !== 0 && exoticType !== 1) fail("invalid_cell_hash_level");
        currentBits = paddedBits(cell.data, cell.bitLength);
      } else {
        if (levelIndex === 0 || exoticType === 1) fail("invalid_cell_hash_level");
        currentBits = computedHashes[hashIndex - hashOffset - 1];
      }

      const childLevel = getChildLevel(exoticType, levelIndex);
      let depth = 0;
      for (const child of children) depth = Math.max(depth, depthAt(child, childLevel));
      if (children.length > 0) depth += 1;
      if (depth > MAX_CELL_DEPTH) fail("cell_depth_exceeded");

      const levelMask = maskApply(mask, levelIndex);
      const d1 = children.length + (exoticType !== -1 ? 8 : 0) + levelMask * 32;
      const d2 = Math.floor(cell.bitLength / 8) + Math.ceil(cell.bitLength / 8);
      const parts = [Uint8Array.of(d1, d2), currentBits];
      for (const child of children) {
        const childDepth = depthAt(child, childLevel);
        parts.push(Uint8Array.of((childDepth >>> 8) & 255, childDepth & 255));
      }
      for (const child of children) parts.push(hashAt(child, childLevel));
      computedDepths.push(depth);
      computedHashes.push(await sha256(concat(parts)));
      hashIndex += 1;
    }

    const hashes = [];
    const depths = [];
    if (pruned) {
      for (let requestedLevel = 0; requestedLevel < 4; requestedLevel += 1) {
        const indexAtLevel = maskIndex(mask, requestedLevel);
        if (indexAtLevel !== popcount(mask)) {
          if (!pruned.hashes[indexAtLevel] || pruned.depths[indexAtLevel] === undefined) fail("invalid_pruned_branch_levels");
          hashes.push(pruned.hashes[indexAtLevel]);
          depths.push(pruned.depths[indexAtLevel]);
        } else {
          hashes.push(computedHashes[0]);
          depths.push(computedDepths[0]);
        }
      }
    } else {
      for (let requestedLevel = 0; requestedLevel < 4; requestedLevel += 1) {
        const slot = maskIndex(mask, requestedLevel);
        if (!computedHashes[slot] || computedDepths[slot] === undefined) fail("invalid_cell_hash_slots");
        hashes.push(computedHashes[slot]);
        depths.push(computedDepths[slot]);
      }
    }
    resolved[index] = { mask, hashes, depths, type: exoticType, index };
  }
  return Object.freeze({
    root: resolved[decodedBOC.rootIndex],
    cells: Object.freeze(resolved)
  });
}

/** Verifies the commitment inside a Merkle proof cell against an independently trusted root hash. */
export async function verifyTONMerkleProofRoot(encodedBOC, trustedRootHashHex) {
  const expected = fromHex(trustedRootHashHex);
  const decoded = decodeSingleRootProofBOC(encodedBOC);
  const computed = await computeTONBOCCellHashes(decoded);
  const rootCell = decoded.cells[decoded.rootIndex];
  if (!rootCell.exotic || rootCell.data[0] !== 3 || rootCell.refs.length !== 1) fail("merkle_proof_root_required");
  const child = computed.cells[rootCell.refs[0]];
  if (!equalBytes(child.hashes[0], expected)) fail("trusted_merkle_root_mismatch");
  return Object.freeze({
    valid: true,
    rootHashHex: toHex(child.hashes[0]),
    rootDepth: child.depths[0],
    proofCellHashHex: toHex(computed.root.hashes[0])
  });
}
