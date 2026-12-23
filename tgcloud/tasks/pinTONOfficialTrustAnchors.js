import { db } from "sdk";
import { TON_TRUST_ANCHORS, validateTONTrustAnchor } from "../lib/ton-trust-anchors.js";

export default async function ({ networks = ["ton-testnet"], confirmation } = {}) {
  if (confirmation !== "PIN_OFFICIAL_TON_GLOBAL_CONFIG") {
    return {
      ok: false,
      requiresConfirmation: true,
      expectedConfirmation: "PIN_OFFICIAL_TON_GLOBAL_CONFIG",
      availableNetworks: Object.keys(TON_TRUST_ANCHORS)
    };
  }
  if (!Array.isArray(networks) || networks.length < 1 ||
      networks.some((network) => !Object.hasOwn(TON_TRUST_ANCHORS, network)) ||
      new Set(networks).size !== networks.length) {
    throw new Error("TON_TRUST_ANCHOR_NETWORKS_INVALID");
  }

  const results = [];
  for (const network of networks) {
    const anchor = TON_TRUST_ANCHORS[network];
    if (!validateTONTrustAnchor(anchor, network)) throw new Error("TON_TRUST_ANCHOR_INVALID:" + network);
    const block = anchor.initBlock;
    const existing = await db.get(
      "SELECT network, workchain, shard, masterchain_seqno, root_hash, file_hash, trust_source, trust_reference " +
      "FROM ton_keyblock_checkpoints WHERE network=:network LIMIT 1",
      { ":network": network }
    );
    if (existing) {
      const existingSeqno = Number(existing.masterchain_seqno);
      const exact = existingSeqno === block.seqno &&
        existing.workchain === block.workchain &&
        String(existing.shard) === block.shard &&
        existing.root_hash === block.rootHash &&
        existing.file_hash === block.fileHash &&
        existing.trust_source === anchor.sourceUrl &&
        existing.trust_reference === "validator.init_block";
      const verifiedAdvance = existingSeqno > block.seqno &&
        existing.workchain === block.workchain &&
        String(existing.shard) === block.shard &&
        /^[0-9a-f]{64}$/.test(existing.root_hash ?? "") &&
        /^[0-9a-f]{64}$/.test(existing.file_hash ?? "") &&
        existing.trust_source === anchor.sourceUrl &&
        existing.trust_reference === "verified_keyblock_chain_from_init_block";
      if (!exact && !verifiedAdvance) throw new Error("TON_TRUST_ANCHOR_CONFLICT:" + network);
      results.push({
        network,
        alreadyPinned: exact,
        advancedCheckpoint: verifiedAdvance,
        seqno: existingSeqno
      });
      continue;
    }

    await db.run(
      "INSERT INTO ton_keyblock_checkpoints " +
      "(network, workchain, shard, masterchain_seqno, root_hash, file_hash, trust_source, trust_reference, updated_at) " +
      "VALUES (:network, :workchain, :shard, :seqno, :root, :file, :source, 'validator.init_block', unixepoch())",
      {
        ":network": network,
        ":workchain": block.workchain,
        ":shard": block.shard,
        ":seqno": block.seqno,
        ":root": block.rootHash,
        ":file": block.fileHash,
        ":source": anchor.sourceUrl
      }
    );
    results.push({
      network,
      pinned: true,
      seqno: block.seqno,
      sourceUrl: anchor.sourceUrl,
      retrievedAt: anchor.retrievedAt,
      trustModel: anchor.trustModel
    });
  }

  return {
    ok: true,
    checkpoints: results,
    mainnetCreditEnabled: false,
    note: "These operator-pinned block IDs are trust anchors only; they do not prove any later block or authorize deposit credit."
  };
}
