import { db } from "sdk";

export default async function () {
  const count = await db.get("SELECT count(*) AS total FROM asset_chain_observations");
  if (Number(count?.total ?? 0) > 0) {
    const duplicate = await db.get(
      "SELECT organization_id, network, transaction_hash FROM asset_chain_observations " +
      "GROUP BY organization_id, network, transaction_hash HAVING count(*) > 1 LIMIT 1"
    );
    if (duplicate) throw new Error("TON_OBSERVATION_DUPLICATES_REQUIRE_REVIEW");
  }
  const oldIndex = await db.get("SELECT name FROM sqlite_master WHERE type='index' AND name='asset_chain_observations_network_tx_uq'");
  if (oldIndex) await db.run("DROP INDEX asset_chain_observations_network_tx_uq");
  const newIndex = await db.get("SELECT name FROM sqlite_master WHERE type='index' AND name='asset_chain_observations_org_network_tx_uq'");
  if (!newIndex) await db.run(
    "CREATE UNIQUE INDEX asset_chain_observations_org_network_tx_uq " +
    "ON asset_chain_observations (organization_id, network, transaction_hash)"
  );
  return { ok: true, uniqueness: "organization_id+network+transaction_hash" };
}
