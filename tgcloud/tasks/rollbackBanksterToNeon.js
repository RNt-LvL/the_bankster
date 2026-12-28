import { db } from "sdk";

export default async function ({ confirmation } = {}) {
  if (confirmation !== "ROLLBACK_TO_NEON") {
    return { ok: false, requiresConfirmation: true, expectedConfirmation: "ROLLBACK_TO_NEON" };
  }
  // Even an unchanged row count can hide edits and soft deletes. Without
  // reverse reconciliation, do not move a live SQLite reader back to Neon.
  const current = await db.get(
    "SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode' LIMIT 1",
    {}
  );
  const mode = current?.config_value ?? "neon_fallback";
  if (mode !== "neon" && mode !== "neon_fallback") {
    throw new Error("CUTOVER_ROLLBACK_RECONCILIATION_REQUIRED");
  }
  return { ok: true, backendMode: mode, alreadyActive: true, sqliteDataPreserved: true };
}
