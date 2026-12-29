// Use only at the two runtime SQLite entry points. Deployment smoke fixtures
// use their own isolated identities and do not select a runtime backend.
const allowed = `EXISTS (SELECT 1 FROM bankster_runtime_config c
  JOIN organization_memberships m ON m.organization_id=:guard_org
  JOIN app_users u ON u.id=m.user_id
  JOIN bankster_migration_runs r ON r.id=m.organization_id AND r.status='complete'
  WHERE c.config_key='backend_mode' AND c.config_value='sqlite_only'
    AND u.auth_subject=:guard_subject AND m.deleted_at IS NULL
    AND m.role IN ('owner','admin','accountant'))`;

export function guardTestnetWrites(db, organizationId, telegramUserId) {
  const scope = { ':guard_org': organizationId, ':guard_subject': 'telegram:' + telegramUserId };
  return {
    get: (...args) => db.get(...args),
    all: (...args) => db.all(...args),
    async run(query, values) {
      let guarded;
      if (query.startsWith('INSERT INTO asset_chain_observations ')) {
        guarded = query.replace(' VALUES ', ' SELECT * FROM (VALUES ')
          .replace(' ON CONFLICT(', ') WHERE ' + allowed + ' ON CONFLICT(');
      } else if (query.startsWith('INSERT INTO asset_chain_watch_addresses ') ||
                 query.startsWith('INSERT INTO asset_chain_observation_checks ')) {
        guarded = query.replace(' VALUES (', ' SELECT ').slice(0, -1) + ' WHERE ' + allowed;
      } else if (query.startsWith('UPDATE asset_chain_watch_addresses ')) {
        guarded = query + ' AND ' + allowed;
      } else throw new Error('UNEXPECTED_TESTNET_WRITE');
      if (!guarded.includes(allowed)) throw new Error('UNGUARDED_TESTNET_WRITE');
      const result = await db.run(guarded, { ...values, ...scope });
      // A duplicate observation is a valid no-op. The final cursor update
      // still has to succeed before reporting success or queuing a new page.
      if (!Number.isSafeInteger(result?.rowsAffected) || result.rowsAffected < 0) throw new Error("TESTNET_WRITE_RESULT_UNKNOWN");
      if (result.rowsAffected === 0 && !query.startsWith('INSERT INTO asset_chain_observations ')) {
        throw new Error('TESTNET_WRITE_AUTHORITY_CHANGED');
      }
      return result;
    }
  };
}
