import { decodeSingleRootProofBOC, decodeTONBase64Strict } from "./ton-boc.js";
import { computeTONBOCCellHashes } from "./ton-cell-hash.js";
import { findTONConfigParamCell } from "./ton-config-params.js";

function fail(code) { throw new Error("TON_BLOCK_PARSER_" + code); }
function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

class CellReader {
  constructor(boc, index) {
    this.boc = boc;
    this.cell = boc.cells[index];
    if (!this.cell) fail("CELL_MISSING");
    this.bitOffset = 0;
    this.refOffset = 0;
  }
  readBit() {
    if (this.bitOffset >= this.cell.bitLength) fail("CELL_BITS_EXHAUSTED");
    const bit = (this.cell.data[this.bitOffset >>> 3] >>> (7 - (this.bitOffset & 7))) & 1;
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
  readInt(width) {
    const value = this.readUint(width);
    const sign = 1n << BigInt(width - 1);
    return Number((value & sign) === 0n ? value : value - (1n << BigInt(width)));
  }
  skipBits(width) {
    if (!Number.isInteger(width) || width < 0 || this.bitOffset + width > this.cell.bitLength) fail("INVALID_SKIP_WIDTH");
    this.bitOffset += width;
  }
  readRef() {
    if (this.refOffset >= this.cell.refs.length) fail("CELL_REFS_EXHAUSTED");
    return this.cell.refs[this.refOffset++];
  }
  readMaybeRef() { return this.readBit() === 1 ? this.readRef() : null; }
  get remainingBits() { return this.cell.bitLength - this.bitOffset; }
  get remainingRefs() { return this.cell.refs.length - this.refOffset; }
  assertFinished(label) {
    if (this.remainingBits !== 0 || this.remainingRefs !== 0) fail(label + "_TRAILING_DATA");
  }
}

function parseShardIdent(reader) {
  if (Number(reader.readUint(2)) !== 0) fail("SHARD_IDENT_MAGIC");
  const prefixBits = Number(reader.readUint(6));
  const workchain = reader.readInt(32);
  const shardPrefix = reader.readUint(64);
  if (prefixBits < 0 || prefixBits > 60) fail("SHARD_IDENT_PREFIX_BITS");
  const shard = shardPrefix | (1n << BigInt(63 - prefixBits));
  return Object.freeze({
    prefixBits,
    workchain,
    shard: BigInt.asIntN(64, shard).toString(),
    shardUnsigned: shard.toString()
  });
}

function parseBlockInfo(boc, index) {
  const reader = new CellReader(boc, index);
  if (Number(reader.readUint(32)) !== 0x9bc7a987) fail("BLOCK_INFO_MAGIC");
  const version = Number(reader.readUint(32));
  const notMaster = reader.readBit() === 1;
  const afterMerge = reader.readBit() === 1;
  const beforeSplit = reader.readBit() === 1;
  const afterSplit = reader.readBit() === 1;
  const wantSplit = reader.readBit() === 1;
  const wantMerge = reader.readBit() === 1;
  const keyBlock = reader.readBit() === 1;
  const vertSeqnoIncr = reader.readBit() === 1;
  const flags = Number(reader.readUint(8));
  const seqno = Number(reader.readUint(32));
  const vertSeqno = Number(reader.readUint(32));
  const shard = parseShardIdent(reader);
  const genUtime = Number(reader.readUint(32));
  const startLt = reader.readUint(64).toString();
  const endLt = reader.readUint(64).toString();
  const genValidatorListHashShort = Number(reader.readUint(32));
  const genCatchainSeqno = Number(reader.readUint(32));
  const minRefMcSeqno = Number(reader.readUint(32));
  const prevKeyBlockSeqno = Number(reader.readUint(32));

  let globalVersion = null;
  if ((flags & 1) !== 0) {
    if (Number(reader.readUint(8)) !== 0xc4) fail("GLOBAL_VERSION_MAGIC");
    globalVersion = Object.freeze({
      version: Number(reader.readUint(32)),
      capabilities: reader.readUint(64).toString()
    });
  }
  if (notMaster) reader.readRef(); // master_ref
  reader.readRef(); // prev_ref
  if (vertSeqnoIncr) reader.readRef(); // prev_vert_ref
  reader.assertFinished("BLOCK_INFO");

  if (seqno <= 0 || genUtime <= 0 || BigInt(endLt) < BigInt(startLt)) fail("BLOCK_INFO_RANGE");
  return Object.freeze({
    version, notMaster, afterMerge, beforeSplit, afterSplit, wantSplit, wantMerge,
    keyBlock, vertSeqnoIncr, flags, seqno, vertSeqno, ...shard, genUtime,
    startLt, endLt, genValidatorListHashShort, genCatchainSeqno,
    minRefMcSeqno, prevKeyBlockSeqno, globalVersion
  });
}

function parseMcBlockExtra(boc, index) {
  const reader = new CellReader(boc, index);
  if (Number(reader.readUint(16)) !== 0xcca5) fail("MC_BLOCK_EXTRA_MAGIC");
  const keyBlock = reader.readBit() === 1;
  const shardHashesPresent = reader.readBit() === 1;
  if (shardHashesPresent) reader.readRef();
  const shardFeesPresent = reader.readBit() === 1;
  if (shardFeesPresent) reader.readRef();
  reader.readRef(); // details
  let configAddressHex = null;
  let configDictIndex = null;
  if (keyBlock) {
    const address = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) address[i] = Number(reader.readUint(8));
    configAddressHex = toHex(address);
    if (reader.readBit() !== 1) fail("EMPTY_CONFIG_PARAMS");
    configDictIndex = reader.readRef();
  }
  reader.assertFinished("MC_BLOCK_EXTRA");
  return Object.freeze({ keyBlock, configAddressHex, configDictIndex });
}

function parseBlockExtra(boc, index) {
  const reader = new CellReader(boc, index);
  if (Number(reader.readUint(32)) !== 0x4a33f6fd) fail("BLOCK_EXTRA_MAGIC");
  reader.readRef(); // in_msg_descr
  reader.readRef(); // out_msg_descr
  reader.readRef(); // account_blocks
  reader.skipBits(256); // rand_seed
  reader.skipBits(256); // created_by
  const customIndex = reader.readMaybeRef();
  reader.assertFinished("BLOCK_EXTRA");
  if (customIndex === null) return Object.freeze({ mcBlockExtra: null });
  return Object.freeze({ mcBlockExtra: parseMcBlockExtra(boc, customIndex) });
}

export async function parseTONBlockBOC(encodedBOC) {
  const decoded = decodeSingleRootProofBOC(encodedBOC);
  const blockReader = new CellReader(decoded, decoded.rootIndex);
  if (Number(blockReader.readUint(32)) !== 0x11ef55aa) fail("BLOCK_MAGIC");
  const globalId = blockReader.readInt(32);
  const infoIndex = blockReader.readRef();
  blockReader.readRef(); // value_flow
  blockReader.readRef(); // state_update
  const extraIndex = blockReader.readRef();
  blockReader.assertFinished("BLOCK");

  const info = parseBlockInfo(decoded, infoIndex);
  const extra = parseBlockExtra(decoded, extraIndex);
  if (info.workchain === -1) {
    if (info.notMaster || !extra.mcBlockExtra || extra.mcBlockExtra.keyBlock !== info.keyBlock) {
      fail("MASTERCHAIN_KEYBLOCK_FLAG_MISMATCH");
    }
  } else if (info.keyBlock) {
    fail("SHARD_BLOCK_MARKED_AS_KEYBLOCK");
  }

  const cellHashes = await computeTONBOCCellHashes(decoded);
  const rootHashHex = toHex(cellHashes.root.hashes[0]);
  const bocBytes = decodeTONBase64Strict(encodedBOC);
  const fileHashHex = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bocBytes)));
  return Object.freeze({
    globalId,
    decodedBOC: decoded,
    info,
    blockId: Object.freeze({
      workchain: info.workchain,
      shard: info.shard,
      seqno: info.seqno,
      rootHashHex,
      fileHashHex
    }),
    configDictIndex: extra.mcBlockExtra?.configDictIndex ?? null,
    configAddressHex: extra.mcBlockExtra?.configAddressHex ?? null,
    isKeyBlock: info.keyBlock
  });
}

export function findTONBlockConfigParam(decodedBOC, block, paramId) {
  if (!block || block.configDictIndex === null || block.configDictIndex === undefined) {
    fail("BLOCK_HAS_NO_CONFIG_PARAMS");
  }
  const cellIndex = findTONConfigParamCell(decodedBOC, block.configDictIndex, paramId, false);
  if (cellIndex === null) fail("CONFIG_PARAM_ABSENT:" + paramId);
  return cellIndex;
}
