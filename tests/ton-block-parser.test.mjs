import test from "node:test";
import assert from "node:assert/strict";
import { TON_SHARD_BLOCK_71398501_BOC_BASE64 } from "./fixtures/ton-shard-block-71398501.js";
import { parseTONBlockBOC } from "../tgcloud/lib/ton-block-parser.js";

test("parses a real TON shard block header and computes its block/file hashes", async () => {
  const block = await parseTONBlockBOC(TON_SHARD_BLOCK_71398501_BOC_BASE64);
  assert.equal(block.info.workchain, 0);
  assert.equal(block.info.seqno, 71398501);
  assert.equal(block.info.notMaster, true);
  assert.equal(block.info.keyBlock, false);
  assert.equal(block.blockId.workchain, 0);
  assert.equal(block.blockId.seqno, 71398501);
  assert.match(block.blockId.rootHashHex, /^[0-9a-f]{64}$/);
  assert.match(block.blockId.fileHashHex, /^[0-9a-f]{64}$/);
  assert.equal(block.isKeyBlock, false);
  assert.equal(block.configDictIndex, null);
});
