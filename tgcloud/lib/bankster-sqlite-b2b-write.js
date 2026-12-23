function result(status, payload) { return { status, payload }; }
function validId(value) { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value); }
function clean(value, max) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function nowSeconds() { return Math.floor(Date.now() / 1000); }
function uuid() { return crypto.randomUUID(); }
function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function sha256(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function membership(db, organizationId, telegramUserId) {
  return db.get(
    "SELECT m.user_id, m.role FROM organization_memberships m " +
    "INNER JOIN app_users u ON u.id = m.user_id " +
    "INNER JOIN bankster_migration_runs r ON r.id = m.organization_id AND r.status='complete' " +
    "WHERE m.organization_id = :org AND u.auth_subject = :subject LIMIT 1",
    { ":org": organizationId, ":subject": "telegram:" + telegramUserId }
  );
}
async function audit(db, org, actor, eventType, subjectType, subjectId, metadata = {}) {
  await db.run(
    "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata, created_at) " +
    "VALUES (:id, :org, :actor, :event, :type, :subject, :metadata, :created)",
    { ":id": uuid(), ":org": org, ":actor": actor, ":event": eventType, ":type": subjectType,
      ":subject": subjectId ?? null, ":metadata": JSON.stringify(metadata), ":created": nowSeconds() }
  );
}
function allowed(role, roles) { return roles.includes(role); }

export async function writeB2BToSQLite({ route, method, query, body, telegramUserId, db }) {
  const organizationId = clean(body.organizationId ?? query.organizationId, 128);
  if (route === "b2bWorkspace" && method === "POST") {
    const rows = await db.all(
      "SELECT o.id, o.name, m.role FROM organizations o INNER JOIN organization_memberships m ON m.organization_id = o.id " +
      "INNER JOIN app_users u ON u.id = m.user_id INNER JOIN bankster_migration_runs r ON r.id = o.id AND r.status='complete' " +
      "WHERE u.auth_subject = :subject ORDER BY o.created_at, o.id LIMIT 1",
      { ":subject": "telegram:" + telegramUserId }
    );
    const row = rows[0];
    return row ? { organizationId: row.id, organizationName: row.name, role: row.role } : result(404, { error: "workspace_not_migrated" });
  }
  if (route === "b2bAcceptInvitation" && method === "POST") {
    const token = clean(body.token, 128);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return result(404, { error: "invalid_or_expired_invitation" });
    const tokenHash = await sha256(token);
    const invite = await db.get(
      "SELECT id, organization_id, role, expires_at, accepted_at, revoked_at FROM organization_invitations WHERE token_hash = :hash LIMIT 1",
      { ":hash": tokenHash }
    );
    if (!invite || invite.accepted_at !== null || invite.revoked_at !== null || Number(invite.expires_at) <= nowSeconds()) {
      return result(404, { error: "invalid_or_expired_invitation" });
    }
    const user = await db.get("SELECT id FROM app_users WHERE auth_subject = :subject LIMIT 1", { ":subject": "telegram:" + telegramUserId });
    if (!user) return result(404, { error: "user_not_found" });
    const existing = await db.get(
      "SELECT id FROM organization_memberships WHERE organization_id = :org AND user_id = :user",
      { ":org": invite.organization_id, ":user": user.id }
    );
    if (existing) return result(409, { error: "already_a_member" });
    await db.run(
      "INSERT INTO organization_memberships (id, organization_id, user_id, role, invited_by_user_id, joined_at, created_at) " +
      "VALUES (:id, :org, :user, :role, NULL, :joined, :created)",
      { ":id": invite.organization_id + ":" + user.id, ":org": invite.organization_id, ":user": user.id,
        ":role": invite.role, ":joined": nowSeconds(), ":created": nowSeconds() }
    );
    await db.run("UPDATE organization_invitations SET accepted_at = :now, accepted_by_user_id = :user WHERE id = :id AND accepted_at IS NULL AND revoked_at IS NULL",
      { ":now": nowSeconds(), ":user": user.id, ":id": invite.id });
    await audit(db, invite.organization_id, user.id, "member.invitation_accepted", "invitation", invite.id);
    return { data: { organizationId: invite.organization_id, role: invite.role } };
  }
  if (!validId(organizationId)) return result(400, { error: "invalid_organization" });
  const access = await membership(db, organizationId, telegramUserId);
  if (!access) return result(404, { error: "organization_not_found" });
  const role = access.role;
  const actor = access.user_id;

  if (route === "b2bCustomers" && method === "POST") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const name = clean(body.name, 200);
    const email = clean(body.email, 320).toLowerCase();
    if (name.length < 1 || email.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return result(400, { error: "invalid_customer" });
    const id = uuid();
    try {
      await db.run("INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id, created_at, updated_at) VALUES (:id,:org,:name,:email,:actor,:now,:now)",
        { ":id": id, ":org": organizationId, ":name": name, ":email": email, ":actor": actor, ":now": nowSeconds() });
    } catch { return result(400, { error: "customer_email_conflict" }); }
    await audit(db, organizationId, actor, "customer.created", "customer", id);
    return { status: 201, data: { id, name, email, createdAt: new Date().toISOString() } };
  }
  if (route === "b2bCustomers" && method === "PATCH") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const id = clean(body.customerId, 128), name = clean(body.name, 200), email = clean(body.email, 320).toLowerCase();
    if (!validId(id) || !name || email.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return result(400, { error: "invalid_customer" });
    const row = await db.get("SELECT id FROM business_customers WHERE id = :id AND organization_id = :org", { ":id": id, ":org": organizationId });
    if (!row) return result(404, { error: "customer_not_found" });
    try { await db.run("UPDATE business_customers SET name=:name,email=:email,updated_by_user_id=:actor,updated_at=:now WHERE id=:id AND organization_id=:org AND deleted_at IS NULL",
      { ":name": name, ":email": email, ":actor": actor, ":now": nowSeconds(), ":id": id, ":org": organizationId }); }
    catch { return result(400, { error: "customer_email_conflict" }); }
    await audit(db, organizationId, actor, "customer.updated", "customer", id);
    return { data: { id, name, email } };
  }
  if (route === "b2bCustomers" && method === "DELETE") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const id = clean(body.customerId, 128);
    if (!validId(id)) return result(400, { error: "invalid_customer" });
    const linked = await db.get("SELECT id FROM business_invoices WHERE organization_id=:org AND customer_id=:id LIMIT 1", { ":org": organizationId, ":id": id });
    if (linked) return result(409, { error: "customer_has_invoices" });
    const row = await db.get("SELECT id FROM business_customers WHERE organization_id=:org AND id=:id", { ":org": organizationId, ":id": id });
    if (!row) return result(404, { error: "customer_not_found" });
    await db.run("UPDATE business_customers SET deleted_at=:now,deleted_by_user_id=:actor,updated_by_user_id=:actor,updated_at=:now WHERE organization_id=:org AND id=:id AND deleted_at IS NULL", { ":now": nowSeconds(), ":actor": actor, ":org": organizationId, ":id": id });
    await audit(db, organizationId, actor, "customer.deleted", "customer", id);
    return { data: { deleted: true } };
  }
  if (route === "b2bInvoices" && method === "POST") {
    if (!allowed(role, ["owner", "admin", "accountant"])) return result(403, { error: "insufficient_role" });
    const customerId = clean(body.customerId, 128), amount = clean(String(body.amount ?? ""), 40), currency = clean(body.currency, 8);
    const description = body.description == null ? null : clean(body.description, 2000);
    const dueDate = body.dueDate == null || body.dueDate === "" ? null : clean(body.dueDate, 10);
    if (!validId(customerId) || !/^(?:0|[1-9]\d{0,29})(?:\.\d{1,8})?$/.test(amount) || !["TON","USDT"].includes(currency) ||
        (dueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate))) return result(400, { error: "invalid_invoice" });
    const customer = await db.get("SELECT id FROM business_customers WHERE id=:id AND organization_id=:org", { ":id": customerId, ":org": organizationId });
    if (!customer) return result(404, { error: "customer_not_found" });
    const id = uuid();
    await db.run("INSERT INTO business_invoices (id,organization_id,customer_id,amount,currency,status,description,due_date,created_by_user_id,created_at,updated_at) VALUES (:id,:org,:customer,:amount,:currency,'draft',:description,:due,:actor,:now,:now)",
      { ":id": id, ":org": organizationId, ":customer": customerId, ":amount": amount, ":currency": currency, ":description": description, ":due": dueDate, ":actor": actor, ":now": nowSeconds() });
    await audit(db, organizationId, actor, "invoice.created", "invoice", id);
    return { status: 201, data: { id, customerId, amount, currency, status: "draft", description, dueDate, createdAt: new Date().toISOString() } };
  }
  if (route === "b2bInvoices" && method === "PATCH") {
    if (!allowed(role, ["owner", "admin", "accountant"])) return result(403, { error: "insufficient_role" });
    const id = clean(body.invoiceId, 128);
    if (!validId(id)) return result(400, { error: "invalid_invoice_id" });
    const invoice = await db.get("SELECT id FROM business_invoices WHERE organization_id=:org AND id=:id AND status='draft'", { ":org": organizationId, ":id": id });
    if (!invoice) return result(404, { error: "invoice_not_found_or_not_draft" });
    await db.run("UPDATE business_invoices SET status='void',voided_by_user_id=:actor,updated_at=:now WHERE organization_id=:org AND id=:id AND status='draft'",
      { ":now": nowSeconds(), ":actor": actor, ":org": organizationId, ":id": id });
    await audit(db, organizationId, actor, "invoice.voided", "invoice", id);
    return { data: { id, status: "void" } };
  }
  if (route === "b2bMembers" && method === "PATCH") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const userId = clean(body.userId, 128), newRole = body.role;
    if (!validId(userId) || !["admin","accountant","viewer"].includes(newRole)) return result(400, { error: "invalid_member_role" });
    if (userId === actor) return result(400, { error: "cannot_change_own_role" });
    const target = await db.get("SELECT role FROM organization_memberships WHERE organization_id=:org AND user_id=:user", { ":org": organizationId, ":user": userId });
    if (!target || target.role === "owner" || (role === "admin" && (target.role === "admin" || newRole === "admin"))) return result(403, { error: "member_not_found_or_not_editable" });
    await db.run("UPDATE organization_memberships SET role=:role,updated_by_user_id=:actor WHERE organization_id=:org AND user_id=:user AND deleted_at IS NULL",
      { ":role": newRole, ":actor": actor, ":org": organizationId, ":user": userId });
    await audit(db, organizationId, actor, "member.role_changed", "membership", userId, { role: newRole });
    return { data: { userId, role: newRole } };
  }
  if (route === "b2bMembers" && method === "DELETE") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const userId = clean(body.userId, 128);
    if (!validId(userId) || userId === actor) return result(400, { error: "invalid_member" });
    const target = await db.get("SELECT role FROM organization_memberships WHERE organization_id=:org AND user_id=:user", { ":org": organizationId, ":user": userId });
    if (!target || target.role === "owner" || (role === "admin" && target.role === "admin")) return result(404, { error: "member_not_found_or_not_removable" });
    await db.run("UPDATE organization_memberships SET deleted_at=:now,deleted_by_user_id=:actor,updated_by_user_id=:actor WHERE organization_id=:org AND user_id=:user AND role <> 'owner' AND deleted_at IS NULL", { ":now": nowSeconds(), ":actor": actor, ":org": organizationId, ":user": userId });
    await audit(db, organizationId, actor, "member.removed", "membership", userId);
    return { data: { removed: true } };
  }
  if (route === "b2bInvitations" && method === "POST") {
    if (!allowed(role, ["owner", "admin"]) || !["admin","accountant","viewer"].includes(body.role) || (role === "admin" && body.role === "admin")) {
      return result(403, { error: "insufficient_role" });
    }
    const active = await db.get("SELECT count(*) AS total FROM organization_invitations WHERE organization_id=:org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>:now",
      { ":org": organizationId, ":now": nowSeconds() });
    if (Number(active?.total ?? 0) >= 20) return result(429, { error: "invitation_limit_reached" });
    const bytes = crypto.getRandomValues(new Uint8Array(32)), token = bytesToBase64Url(bytes), tokenHash = await sha256(token);
    const id = uuid(), expiresAt = nowSeconds() + 7 * 86400;
    await db.run("INSERT INTO organization_invitations (id,organization_id,token_hash,role,created_by_user_id,created_at,expires_at) VALUES (:id,:org,:hash,:role,:actor,:now,:expires)",
      { ":id": id, ":org": organizationId, ":hash": tokenHash, ":role": body.role, ":actor": actor, ":now": nowSeconds(), ":expires": expiresAt });
    await audit(db, organizationId, actor, "member.invitation_created", "invitation", id, { role: body.role });
    return { status: 201, data: { id, role: body.role, expiresAt: new Date(expiresAt * 1000).toISOString(), token } };
  }
  if (route === "b2bInvitations" && method === "DELETE") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "forbidden" });
    const id = clean(body.invitationId, 128);
    if (!validId(id)) return result(400, { error: "invalid_invitation" });
    const invite = await db.get("SELECT id FROM organization_invitations WHERE id=:id AND organization_id=:org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>:now",
      { ":id": id, ":org": organizationId, ":now": nowSeconds() });
    if (!invite) return result(409, { error: "invitation_not_active" });
    await db.run("UPDATE organization_invitations SET revoked_at=:now WHERE id=:id AND organization_id=:org",
      { ":now": nowSeconds(), ":id": id, ":org": organizationId });
    await audit(db, organizationId, actor, "member.invitation_revoked", "invitation", id);
    return { data: { revoked: true } };
  }
  if (route === "b2bTransferOwnership" && method === "POST") {
    if (role !== "owner") return result(403, { error: "insufficient_role" });
    const targetUserId = clean(body.targetUserId, 128);
    if (!validId(targetUserId) || targetUserId === actor) return result(400, { error: "invalid_ownership_transfer" });
    const target = await db.get("SELECT id, role FROM organization_memberships WHERE organization_id=:org AND user_id=:user",
      { ":org": organizationId, ":user": targetUserId });
    if (!target) return result(404, { error: "target_member_not_found" });
    await db.run("UPDATE organization_memberships SET role='admin' WHERE organization_id=:org AND user_id=:owner AND role='owner'",
      { ":org": organizationId, ":owner": actor });
    await db.run("UPDATE organization_memberships SET role='owner' WHERE organization_id=:org AND user_id=:target",
      { ":org": organizationId, ":target": targetUserId });
    await db.run("UPDATE organizations SET owner_user_id=:target,updated_at=:now WHERE id=:org",
      { ":target": targetUserId, ":now": nowSeconds(), ":org": organizationId });
    await audit(db, organizationId, actor, "organization.ownership_transferred", "organization", organizationId, { targetUserId });
    return { data: { transferred: true, newOwnerUserId: targetUserId } };
  }
  return result(501, { error: "endpoint_not_migrated" });
}
