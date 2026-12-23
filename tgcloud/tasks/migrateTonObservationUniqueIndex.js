import { db } from "sdk";

export default async function () {
  const indexes = await db.all(
    "SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='asset_chain_observations' ORDER BY name",
    {}
  );
  const names = new Set(indexes.map((row) => row.name));
  const compositePresent = names.has("asset_chain_observations_org_network_tx_uq");
  if (!compositePresent) {
    throw new Error("TON_OBSERVATION_COMPOSITE_INDEX_MISSING: apply the declared schema migration before enabling multi-tenant observations");
  }
  return {
    ok: true,
    compositeUniqueIndex: true,
    legacyGlobalIndexPresent: names.has("asset_chain_observations_network_tx_uq"),
    indexes: indexes.map((row) => row.name)
  };
}
