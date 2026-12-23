import test from "node:test";
import assert from "node:assert/strict";
import { TON_TRUST_ANCHORS, getTONTrustAnchor, validateTONTrustAnchor } from "../tgcloud/lib/ton-trust-anchors.js";

test("pins explicit official TON mainnet and testnet initialization checkpoints", () => {
  for (const network of ["ton-mainnet", "ton-testnet"]) {
    const anchor = getTONTrustAnchor(network);
    assert.ok(anchor);
    assert.equal(validateTONTrustAnchor(anchor, network), true);
    assert.equal(anchor.initBlock.workchain, -1);
    assert.equal(anchor.initBlock.shard, "-9223372036854775808");
    assert.equal(anchor.initBlock.rootHash.length, 64);
    assert.equal(anchor.initBlock.fileHash.length, 64);
    assert.equal(anchor.trustModel, "operator_pinned_official_global_config_https");
  }
  assert.equal(getTONTrustAnchor("ton-unknown"), null);
});

test("rejects a trust anchor copied to the wrong network or altered source", () => {
  const testnet = TON_TRUST_ANCHORS["ton-testnet"];
  assert.equal(validateTONTrustAnchor(testnet, "ton-mainnet"), false);
  assert.equal(validateTONTrustAnchor({ ...testnet, network: "ton-mainnet" }, "ton-mainnet"), false);
  assert.equal(validateTONTrustAnchor({ ...testnet, sourceUrl: "https://untrusted.example/config.json" }, "ton-testnet"), false);
  assert.equal(validateTONTrustAnchor({ ...testnet, initBlock: { ...testnet.initBlock, rootHash: "00" } }, "ton-testnet"), false);
  assert.equal(validateTONTrustAnchor({ ...testnet, zeroState: { ...testnet.zeroState, seqno: 1 } }, "ton-testnet"), false);
  assert.equal(validateTONTrustAnchor({ ...testnet, hardforks: [{ ...testnet.hardforks[0], seqno: testnet.initBlock.seqno }] }, "ton-testnet"), false);
});
