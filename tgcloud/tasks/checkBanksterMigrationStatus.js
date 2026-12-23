import { db } from "sdk";

export default async function () {
  const [runs, backend, checkpoints] = await Promise.all([
    db.all("SELECT status,row_counts FROM bankster_migration_runs", {}),
    db.get("SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode' LIMIT 1", {}),
    db.all("SELECT network,masterchain_seqno,trust_source FROM ton_keyblock_checkpoints ORDER BY network", {})
  ]);
  const byStatus = { complete: 0, importing: 0, other: 0 };
  const rowsImported = {};
  for (const run of runs) {
    if (run.status === "complete") byStatus.complete += 1;
    else if (run.status === "importing") byStatus.importing += 1;
    else byStatus.other += 1;
    let counts = run.row_counts;
    if (typeof counts === "string") {
      try { counts = JSON.parse(counts); } catch { counts = {}; }
    }
    if (counts && typeof counts === "object" && !Array.isArray(counts)) {
      for (const [table, count] of Object.entries(counts)) {
        if (Number.isSafeInteger(Number(count)) && Number(count) >= 0) rowsImported[table] = (rowsImported[table] ?? 0) + Number(count);
      }
    }
  }
  const [observations, ledgerTransactions, deposits, verifiedProofs, keyblockCheckpoints] = await Promise.all([
    db.get("SELECT count(*) AS total FROM asset_chain_observations", {}),
    db.get("SELECT count(*) AS total FROM asset_ledger_transactions", {}),
    db.get("SELECT count(*) AS total FROM asset_deposits", {}),
    db.get("SELECT count(*) AS total FROM asset_chain_verified_proofs", {}),
    db.get("SELECT count(*) AS total FROM ton_keyblock_checkpoints", {})
  ]);
  return {
    ok: true,
    backendMode: backend?.config_value ?? "neon_fallback",
    organizations: runs.length,
    byStatus,
    rowsImported,
    ton: {
      observations: Number(observations?.total ?? 0),
      ledgerTransactions: Number(ledgerTransactions?.total ?? 0),
      deposits: Number(deposits?.total ?? 0),
      verifiedProofs: Number(verifiedProofs?.total ?? 0),
      keyblockCheckpoints: Number(keyblockCheckpoints?.total ?? 0),
      pinnedCheckpoints: checkpoints.map((row) => ({ network: row.network, seqno: Number(row.masterchain_seqno), trustSource: row.trust_source })),
      mainnetCreditEnabled: false
    }
  };
}
