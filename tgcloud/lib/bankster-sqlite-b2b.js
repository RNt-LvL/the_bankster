function iso(value) {
  return value === null || value === undefined ? null : new Date(Number(value) * 1000).toISOString();
}

function response(status, payload) {
  return { status, payload };
}

async function organizationsForUser(telegramUserId, db) {
  return db.all(
    "SELECT o.id AS organization_id, o.name, m.role, m.joined_at, r.id AS migration_id FROM organization_memberships m " +
    "INNER JOIN app_users u ON u.id = m.user_id INNER JOIN organizations o ON o.id = m.organization_id " +
    "LEFT JOIN bankster_migration_runs r ON r.id = o.id AND r.status = 'complete' " +
    "WHERE u.auth_subject = :subject AND m.deleted_at IS NULL ORDER BY o.created_at, o.id",
    { ":subject": "telegram:" + telegramUserId }
  );
}

export async function readB2BFromSQLite({ route, query, telegramUserId, db }) {
  if (route === "b2bOrganizations") {
    const rows = await organizationsForUser(telegramUserId, db);
    if (!rows.length) return { data: [] };
    if (rows.some((row) => row.migration_id === null)) return null;
    return { data: rows.map((row) => ({
      organizationId: row.organization_id,
      name: row.name,
      role: row.role,
      joinedAt: iso(row.joined_at)
    })) };
  }

  if (route === "b2bWorkspace") {
    const rows = await organizationsForUser(telegramUserId, db);
    if (!rows.length || rows.some((row) => row.migration_id === null)) return null;
    const requested = typeof query.organizationId === "string" ? query.organizationId : "";
    const selected = requested ? rows.find((row) => row.organization_id === requested) : rows[0];
    if (!selected) return response(404, { error: "organization_not_found" });
    return {
      organizationId: selected.organization_id,
      organizationName: selected.name,
      role: selected.role
    };
  }

  const organizationId = typeof query.organizationId === "string" ? query.organizationId : "";
  if (!organizationId) return null;
  const marker = await db.get(
    "SELECT id FROM bankster_migration_runs WHERE id = :id AND status = 'complete'",
    { ":id": organizationId }
  );
  if (!marker) return null;

  const access = await db.get(
    "SELECT m.user_id, m.role FROM organization_memberships m " +
    "INNER JOIN app_users u ON u.id = m.user_id " +
    "WHERE m.organization_id = :organization_id AND m.deleted_at IS NULL AND u.auth_subject = :subject LIMIT 1",
    { ":organization_id": organizationId, ":subject": "telegram:" + telegramUserId }
  );
  if (!access) return response(404, { error: "organization_not_found" });
  if (!["owner", "admin", "accountant", "viewer"].includes(access.role)) {
    return response(403, { error: "forbidden" });
  }

  if (route === "b2bCustomers") {
    const rows = await db.all(
      "SELECT id, name, email, created_at FROM business_customers WHERE organization_id = :org AND deleted_at IS NULL ORDER BY created_at DESC, id LIMIT 500",
      { ":org": organizationId }
    );
    return { data: rows.map((row) => ({ id: row.id, name: row.name, email: row.email, createdAt: iso(row.created_at) })) };
  }

  if (route === "b2bInvoices") {
    const rows = await db.all(
      "SELECT id, customer_id, amount, currency, status, description, due_date, created_at FROM business_invoices WHERE organization_id = :org ORDER BY created_at DESC, id LIMIT 500",
      { ":org": organizationId }
    );
    return { data: rows.map((row) => ({
      id: row.id, customerId: row.customer_id, amount: String(row.amount), currency: row.currency,
      status: row.status, description: row.description, dueDate: row.due_date ?? null, createdAt: iso(row.created_at)
    })) };
  }

  if (route === "b2bMembers") {
    const rows = await db.all(
      "SELECT m.user_id, u.display_name, u.email, m.role, m.joined_at FROM organization_memberships m " +
      "INNER JOIN app_users u ON u.id = m.user_id WHERE m.organization_id = :org AND m.deleted_at IS NULL " +
      "ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'accountant' THEN 2 ELSE 3 END, m.joined_at ASC",
      { ":org": organizationId }
    );
    return { data: rows.map((row) => ({
      userId: row.user_id, displayName: row.display_name, email: row.email, role: row.role, joinedAt: iso(row.joined_at)
    })) };
  }

  if (route === "b2bInvitations") {
    if (!["owner", "admin"].includes(access.role)) return response(403, { error: "forbidden" });
    const rows = await db.all(
      "SELECT id, role, created_at, expires_at, accepted_at, revoked_at FROM organization_invitations " +
      "WHERE organization_id = :org ORDER BY created_at DESC LIMIT 100",
      { ":org": organizationId }
    );
    return { data: rows.map((row) => ({
      id: row.id, role: row.role, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at),
      status: row.accepted_at !== null ? "accepted" : row.revoked_at !== null ? "revoked" :
        Number(row.expires_at) * 1000 <= Date.now() ? "expired" : "active"
    })) };
  }

  if (route === "b2bAudit") {
    const isCsv = query.format === "csv";
    const rows = await db.all(
      "SELECT id, actor_user_id, event_type, subject_type, subject_id, created_at FROM organization_audit_events " +
      "WHERE organization_id = :org ORDER BY created_at DESC, id DESC LIMIT :limit",
      { ":org": organizationId, ":limit": isCsv ? 1000 : 100 }
    );
    if (isCsv) {
      const csvCell = (value) => {
        const text = value === null || value === undefined ? "" : String(value);
        const first = text.trimStart()[0];
        const safe = first && "=+-@".includes(first) ? "'" + text : text;
        return '"' + safe.replace(/"/g, '""') + '"';
      };
      const csvRows = [
        ["Event ID", "Occurred at (UTC)", "Event type", "Actor", "Subject type", "Subject ID"],
        ...rows.map((row) => [row.id, iso(row.created_at), row.event_type, row.actor_user_id ? "Telegram member" : "System", row.subject_type, row.subject_id ?? ""])
      ];
      return {
        csv: "\uFEFF" + csvRows.map((row) => row.map(csvCell).join(",")).join(String.fromCharCode(13, 10)) + String.fromCharCode(13, 10),
        filename: "the-bankster-audit-" + new Date().toISOString().slice(0, 10) + ".csv"
      };
    }
    return { data: rows.map((row) => ({
      id: row.id, actorUserId: row.actor_user_id, eventType: row.event_type,
      subjectType: row.subject_type, subjectId: row.subject_id, createdAt: iso(row.created_at)
    })) };
  }

  return null;
}
