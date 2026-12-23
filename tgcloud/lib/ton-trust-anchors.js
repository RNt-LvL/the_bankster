// Operator-pinned block identifiers copied from TON's official global network configs.
// These are trust anchors, not proof results. Updating them requires review of the
// official config URL and must never be driven by a proof-provider response.
const MAINNET_SOURCE = "https://ton-blockchain.github.io/global.config.json";
const TESTNET_SOURCE = "https://ton-blockchain.github.io/testnet-global.config.json";
const PINNED_AT = "2026-12-23";

export const TON_TRUST_ANCHORS = Object.freeze({
  "ton-mainnet": Object.freeze({
    network: "ton-mainnet",
    sourceUrl: MAINNET_SOURCE,
    retrievedAt: PINNED_AT,
    trustModel: "operator_pinned_official_global_config_https",
    zeroState: Object.freeze({
      workchain: -1,
      shard: "-9223372036854775808",
      seqno: 0,
      rootHash: "17a3a92992aabea785a7a090985a265cd31f323d849da51239737e321fb05569",
      fileHash: "5e994fcf4d425c0a6ce6a792594b7173205f740a39cd56f537defd28b48a0f6e"
    }),
    initBlock: Object.freeze({
      workchain: -1,
      shard: "-9223372036854775808",
      seqno: 46894135,
      rootHash: "3048e69a12cf946ebc99b4cf9ca61c3ff4b3fcc88c4015763ac01204ecc1bf9f",
      fileHash: "bbdac0b4543e9141449ceb37c3c63ba6e9cc4e2c904d77f56d17e44acf1d1bed"
    }),
    hardforks: Object.freeze([
      Object.freeze({
        workchain: -1, shard: "-9223372036854775808", seqno: 8536841,
        rootHash: "d3c2a973d5f1acc282e8117f15e3473d2dcc10bd7f562fdf414fc2f442d4ae47",
        fileHash: "b7ff5504f38317b65d8789ec9c0e3d769aceebd9d034ca982fece4e5b0a357ff"
      })
    ])
  }),
  "ton-testnet": Object.freeze({
    network: "ton-testnet",
    sourceUrl: TESTNET_SOURCE,
    retrievedAt: PINNED_AT,
    trustModel: "operator_pinned_official_global_config_https",
    zeroState: Object.freeze({
      workchain: -1,
      shard: "-9223372036854775808",
      seqno: 0,
      rootHash: "823f81f306ff02694f935cf5021548e3ce2b86b529812af6a12148879e95a128",
      fileHash: "67e20ac184b9e039a62667acc3f9c00f90f359a76738233379efa47604980ce8"
    }),
    initBlock: Object.freeze({
      workchain: -1,
      shard: "-9223372036854775808",
      seqno: 58834988,
      rootHash: "8c711614c06a513e026dd1456f2f01a3b5b412f5a99ff1b050e23e9b103231d9",
      fileHash: "898c25a4599a33bea0b442e80ec3877461eaac824b497ebbbc670f7d077925d7"
    }),
    hardforks: Object.freeze([
      Object.freeze({
        workchain: -1, shard: "-9223372036854775808", seqno: 5141579,
        rootHash: "e894aa2182245bbcbc228af17db401a178ae6379178dca188103b14c9a635d70",
        fileHash: "8c5dd14c3f8ec8ea0ff8e23da088dd57a33c11a3a1f44fbcf9cde6e4990f61d8"
      }),
      Object.freeze({
        workchain: -1, shard: "-9223372036854775808", seqno: 5172980,
        rootHash: "d39e1508d36d504c181a845ed738c7fbd6f5ab6d7f31e33eddf3a8efa55c8deb",
        fileHash: "5ab36832b9f950854f0d5fee83f54f8d86adbdd7bc4cfbf3e6fd5560708b3e1f"
      }),
      Object.freeze({
        workchain: -1, shard: "-9223372036854775808", seqno: 5176527,
        rootHash: "4a83cba8c7bd0f3dba6093ce1833870294d27b98b491716d466461ff33cc1ae2",
        fileHash: "c516b1814c204d76056f5e989d1f90f9556c7332e5ea3998c2fce143f9dcae1e"
      })
    ])
  })
});

export function getTONTrustAnchor(network) {
  return TON_TRUST_ANCHORS[network] ?? null;
}

export function validateTONTrustAnchor(anchor, expectedNetwork) {
  const pinned = TON_TRUST_ANCHORS[expectedNetwork];
  if (!pinned || anchor !== pinned || anchor.network !== expectedNetwork ||
      anchor.trustModel !== "operator_pinned_official_global_config_https" ||
      anchor.sourceUrl !== (expectedNetwork === "ton-mainnet" ? MAINNET_SOURCE : TESTNET_SOURCE) ||
      !/^\\d{4}-\\d{2}-\\d{2}$/.test(anchor.retrievedAt ?? "")) return false;

  const validHash = (value) => /^[0-9a-f]{64}$/.test(value ?? "");
  const validBlock = (block, requirePositiveSeqno) =>
    block && block.workchain === -1 &&
    String(block.shard) === "-9223372036854775808" &&
    Number.isInteger(block.seqno) &&
    (requirePositiveSeqno ? block.seqno > 0 : block.seqno === 0) &&
    validHash(block.rootHash) && validHash(block.fileHash);

  if (!validBlock(anchor.zeroState, false) || !validBlock(anchor.initBlock, true) ||
      !Array.isArray(anchor.hardforks)) return false;

  let previousSeqno = 0;
  for (const hardfork of anchor.hardforks) {
    if (!validBlock(hardfork, true) || hardfork.seqno <= previousSeqno ||
        hardfork.seqno >= anchor.initBlock.seqno) return false;
    previousSeqno = hardfork.seqno;
  }
  return true;
}
