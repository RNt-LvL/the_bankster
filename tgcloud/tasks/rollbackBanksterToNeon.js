import { db } from "sdk";

export default async function ({ confirmation } = {}) {
  if (confirmation !== "ROLLBACK_TO_NEON") {
    return { ok: false, requiresConfirmation: true, expectedConfirmation: "ROLLBACK_TO_NEON" };
  }
  await db.run(
    "INSERT INTO bankster_runtime_config (config_key, config_value, updated_at) VALUES ('backend_mode', 'neon', unixepoch()) " +
    "ON CONFLICT(config_key) DO UPDATE SET config_value='neon', updated_at=excluded.updated_at",
    {}
  );
  const current = await db.get(
    "SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode' LIMIT 1",
    {}
  );
  if (current?.config_value !== "neon") throw new Error("CUTOVER_ROLLBACK_FAILED");
  return { ok: true, backendMode: "neon", sqliteDataPreserved: true };
}
