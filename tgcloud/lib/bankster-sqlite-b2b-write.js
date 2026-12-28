import { hasOnlyKeys, normalizeCustomerInput, normalizeInvoiceInput, ORG_ID_PATTERN } from "./b2b-validation.js";
import { base64UrlEncode, utf8Encode } from "./encoding.js";
function result(status, payload) { return { status, payload }; }
function validId(value) { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value); }
function clean(value, max) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
function nowSeconds() { return Math.floor(Date.now() / 1000); }
function uuid() { return crypto.randomUUID(); }
function bytesToBase64Url(bytes) { return base64UrlEncode(bytes); }
async function sha256(value) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", utf8Encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
async function membership(db, organizationId, telegramUserId) {
  return db.get(
    "SELECT m.user_id, m.role FROM organization_memberships m " +
    "INNER JOIN app_users u ON u.id = m.user_id " +
    "INNER JOIN bankster_migration_runs r ON r.id = m.organization_id AND r.status='complete' " +
    "WHERE m.organization_id = :org AND m.deleted_at IS NULL AND u.auth_subject = :subject LIMIT 1",
    { ":org": organizationId, ":subject": "telegram:" + telegramUserId }
  );
}
function allowed(role, roles) { return roles.includes(role); }

export async function writeB2BToSQLite({ route, method, query, body, telegramUserId, db }) {
  const organizationId = clean(body.organizationId ?? query.organizationId, 128);
  if (route === "b2bWorkspace" && method === "POST") {
    const subject = "telegram:" + telegramUserId;
    const rows = await db.all(
      "SELECT o.id, o.name, m.role FROM organizations o INNER JOIN organization_memberships m ON m.organization_id = o.id " +
      "INNER JOIN app_users u ON u.id = m.user_id INNER JOIN bankster_migration_runs r ON r.id = o.id AND r.status='complete' " +
      "WHERE u.auth_subject = :subject AND m.deleted_at IS NULL ORDER BY o.created_at, o.id LIMIT 1",
      { ":subject": subject }
    );
    if (rows[0]) return {
      organizationId: rows[0].id,
      organizationName: rows[0].name,
      role: rows[0].role
    };

    const now = nowSeconds();
    await db.run(
      "INSERT INTO app_users (id, auth_subject, created_at, updated_at) VALUES (:id, :subject, :now, :now) ON CONFLICT(auth_subject) DO NOTHING",
      { ":id": "tg_" + telegramUserId, ":subject": subject, ":now": now }
    );
    const user = await db.get("SELECT id FROM app_users WHERE auth_subject=:subject LIMIT 1", { ":subject": subject });
    if (!user) return result(503, { error: "service_unavailable" });

    const organizationId = "org_" + uuid().replace(/-/g, "");
    const name = clean(body.name ?? body.organizationName, 160) || "My Business";
    await db.run(
      "INSERT INTO organizations (id, name, owner_user_id, updated_by_user_id, created_at, updated_at) " +
      "VALUES (:id, :name, :owner, :owner, :now, :now)",
      { ":id": organizationId, ":name": name, ":owner": user.id, ":now": now }
    );

    const created = await db.get(
      "SELECT o.id, o.name, m.role FROM organizations o " +
      "INNER JOIN organization_memberships m ON m.organization_id=o.id " +
      "WHERE o.id=:org AND m.user_id=:user AND m.deleted_at IS NULL LIMIT 1",
      { ":org": organizationId, ":user": user.id }
    );
    const marker = await db.get(
      "SELECT id,status FROM bankster_migration_runs WHERE id=:org AND status='complete'",
      { ":org": organizationId }
    );
    if (!created || !marker) return result(503, { error: "workspace_creation_incomplete" });
    return { organizationId: created.id, organizationName: created.name, role: created.role };
  }
  if (route === "b2bAcceptInvitation" && method === "POST") {
    const token = clean(body.token, 128);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return result(404, { error: "invalid_or_expired_invitation" });
    const tokenHash = await sha256(token);
    const invite = await db.get(
      "SELECT i.id, i.organization_id, i.role, i.expires_at, i.accepted_at, i.revoked_at FROM organization_invitations i INNER JOIN bankster_migration_runs r ON r.id = i.organization_id AND r.status = 'complete' WHERE token_hash = :hash LIMIT 1",
      { ":hash": tokenHash }
    );
    if (!invite || invite.accepted_at !== null || invite.revoked_at !== null || Number(invite.expires_at) <= nowSeconds()) {
      return result(404, { error: "invalid_or_expired_invitation" });
    }
    await db.run(
      "INSERT INTO app_users (id, auth_subject, created_at, updated_at) VALUES (:id, :subject, :now, :now) ON CONFLICT(auth_subject) DO NOTHING",
      { ":id": "tg_" + telegramUserId, ":subject": "telegram:" + telegramUserId, ":now": nowSeconds() }
    );
    const user = await db.get("SELECT id FROM app_users WHERE auth_subject = :subject LIMIT 1", { ":subject": "telegram:" + telegramUserId });
    if (!user) return result(503, { error: "service_unavailable" });
    const existingMembership = await db.get(
      "SELECT id FROM organization_memberships WHERE organization_id = :org AND user_id = :user AND deleted_at IS NULL LIMIT 1",
      { ":org": invite.organization_id, ":user": user.id }
    );
    if (existingMembership) return result(409, { error: "already_a_member" });
    const updated = await db.run(
      "UPDATE organization_invitations SET accepted_at = :now, accepted_by_user_id = :user WHERE id = :id AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > :now RETURNING organization_id, role",
      { ":now": nowSeconds(), ":user": user.id, ":id": invite.id }
    );
    const accepted = updated.rows?.[0];
    return accepted ? { data: { organizationId: accepted.organization_id, role: accepted.role } } :
      result(404, { error: "invalid_or_expired_invitation" });
  }
  if (!validId(organizationId)) return result(400, { error: "invalid_organization" });
  const access = await membership(db, organizationId, telegramUserId);
  if (!access) return result(404, { error: "organization_not_found" });
  const role = access.role;
  const actor = access.user_id;

  if (route === "b2bCustomers" && method === "POST") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const customer = normalizeCustomerInput(body);
    if (!customer) return result(400, { error: "invalid_customer" });
    const name = customer.name;
    const email = customer.email;
    const id = uuid();
    try {
      await db.run("INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id, created_at, updated_at) VALUES (:id,:org,:name,:email,:actor,:now,:now)",
        { ":id": id, ":org": organizationId, ":name": name, ":email": email, ":actor": actor, ":now": nowSeconds() });
    } catch { return result(400, { error: "customer_email_conflict" }); }
    return { status: 201, data: { id, name, email, createdAt: new Date().toISOString() } };
  }
  if (route === "b2bCustomers" && method === "PATCH") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    if (!hasOnlyKeys(body, ["customerId", "name", "email"])) return result(400, { error: "invalid_customer" });
    const id = clean(body.customerId, 128);
    const customer = normalizeCustomerInput({ name: body.name, email: body.email });
    if (!validId(id) || !customer) return result(400, { error: "invalid_customer" });
    const name = customer.name, email = customer.email;
    let updated;
    try { updated = await db.run("UPDATE business_customers SET name=:name,email=:email,updated_by_user_id=:actor,updated_at=:now WHERE id=:id AND organization_id=:org AND deleted_at IS NULL RETURNING id",
      { ":name": name, ":email": email, ":actor": actor, ":now": nowSeconds(), ":id": id, ":org": organizationId }); }
    catch { return result(400, { error: "customer_email_conflict" }); }
    if (!updated.rows?.length) return result(404, { error: "customer_not_found" });
    return { data: { id, name, email } };
  }
  if (route === "b2bCustomers" && method === "DELETE") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const id = clean(body.customerId, 128);
    if (!validId(id)) return result(400, { error: "invalid_customer" });
    const linked = await db.get("SELECT id FROM business_invoices WHERE organization_id=:org AND customer_id=:id LIMIT 1", { ":org": organizationId, ":id": id });
    if (linked) return result(409, { error: "customer_has_invoices" });
    const deleted = await db.run("UPDATE business_customers SET deleted_at=:now,deleted_by_user_id=:actor,updated_by_user_id=:actor,updated_at=:now WHERE organization_id=:org AND id=:id AND deleted_at IS NULL RETURNING id", { ":now": nowSeconds(), ":actor": actor, ":org": organizationId, ":id": id });
    if (!deleted.rows?.length) return result(404, { error: "customer_not_found" });
    return { data: { deleted: true } };
  }
  if (route === "b2bInvoices" && method === "POST") {
    if (!allowed(role, ["owner", "admin", "accountant"])) return result(403, { error: "insufficient_role" });
    const invoice = normalizeInvoiceInput(body);
    if (!invoice) return result(400, { error: "invalid_invoice" });
    const customerId = invoice.customerId, amount = invoice.amount, currency = invoice.currency;
    const description = invoice.description, dueDate = invoice.dueDate;
    const customer = await db.get("SELECT id FROM business_customers WHERE id=:id AND organization_id=:org AND deleted_at IS NULL", { ":id": customerId, ":org": organizationId });
    if (!customer) return result(404, { error: "customer_not_found" });
    const id = uuid();
    await db.run("INSERT INTO business_invoices (id,organization_id,customer_id,amount,currency,status,description,due_date,created_by_user_id,created_at,updated_at) VALUES (:id,:org,:customer,:amount,:currency,'draft',:description,:due,:actor,:now,:now)",
      { ":id": id, ":org": organizationId, ":customer": customerId, ":amount": amount, ":currency": currency, ":description": description, ":due": dueDate, ":actor": actor, ":now": nowSeconds() });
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
    return { data: { id, status: "void" } };
  }
  if (route === "b2bMembers" && method === "PATCH") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const userId = clean(body.userId, 128), newRole = body.role;
    if (!validId(userId) || !["admin","accountant","viewer"].includes(newRole)) return result(400, { error: "invalid_member_role" });
    if (userId === actor) return result(400, { error: "cannot_change_own_role" });
    const target = await db.get("SELECT role FROM organization_memberships WHERE organization_id=:org AND user_id=:user AND deleted_at IS NULL", { ":org": organizationId, ":user": userId });
    if (!target || target.role === "owner" || (role === "admin" && (target.role === "admin" || newRole === "admin"))) return result(403, { error: "member_not_found_or_not_editable" });
    const updated = await db.run("UPDATE organization_memberships SET role=:role,updated_by_user_id=:actor WHERE organization_id=:org AND user_id=:user AND role=:expected AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id=:org AND m.user_id=:actor AND m.role=:actorRole AND m.deleted_at IS NULL) RETURNING user_id",
      { ":role": newRole, ":actor": actor, ":org": organizationId, ":user": userId, ":expected": target.role, ":actorRole": role });
    if (updated?.rows?.length !== 1) return result(409, { error: "member_state_changed" });
    return { data: { userId, role: newRole } };
  }
  if (route === "b2bMembers" && method === "DELETE") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "insufficient_role" });
    const userId = clean(body.userId, 128);
    if (!validId(userId) || userId === actor) return result(400, { error: "invalid_member" });
    const target = await db.get("SELECT role FROM organization_memberships WHERE organization_id=:org AND user_id=:user AND deleted_at IS NULL", { ":org": organizationId, ":user": userId });
    if (!target || target.role === "owner" || (role === "admin" && target.role === "admin")) return result(404, { error: "member_not_found_or_not_removable" });
    const removed = await db.run("UPDATE organization_memberships SET deleted_at=:now,deleted_by_user_id=:actor,updated_by_user_id=:actor WHERE organization_id=:org AND user_id=:user AND role=:expected AND role <> 'owner' AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id=:org AND m.user_id=:actor AND m.role=:actorRole AND m.deleted_at IS NULL) RETURNING user_id", { ":now": nowSeconds(), ":actor": actor, ":org": organizationId, ":user": userId, ":expected": target.role, ":actorRole": role });
    if (removed?.rows?.length !== 1) return result(404, { error: "member_not_found_or_not_removable" });
    return { data: { removed: true } };
  }
  if (route === "b2bInvitations" && method === "POST") {
    if (!hasOnlyKeys(body, ["organizationId", "role"]) || !allowed(role, ["owner", "admin"]) || !["admin","accountant","viewer"].includes(body.role) || (role === "admin" && body.role === "admin")) {
      return result(403, { error: "insufficient_role" });
    }
    const active = await db.get("SELECT count(*) AS total FROM organization_invitations WHERE organization_id=:org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>:now",
      { ":org": organizationId, ":now": nowSeconds() });
    if (Number(active?.total ?? 0) >= 20) return result(429, { error: "invitation_limit_reached" });
    const bytes = crypto.getRandomValues(new Uint8Array(32)), token = bytesToBase64Url(bytes), tokenHash = await sha256(token);
    const id = uuid(), expiresAt = nowSeconds() + 7 * 86400;
    await db.run("INSERT INTO organization_invitations (id,organization_id,token_hash,role,created_by_user_id,created_at,expires_at) VALUES (:id,:org,:hash,:role,:actor,:now,:expires)",
      { ":id": id, ":org": organizationId, ":hash": tokenHash, ":role": body.role, ":actor": actor, ":now": nowSeconds(), ":expires": expiresAt });
    return { status: 201, data: { id, role: body.role, expiresAt: new Date(expiresAt * 1000).toISOString(), token } };
  }
  if (route === "b2bInvitations" && method === "DELETE") {
    if (!allowed(role, ["owner", "admin"])) return result(403, { error: "forbidden" });
    const id = clean(body.invitationId, 128);
    if (!validId(id)) return result(400, { error: "invalid_invitation" });
    const invite = await db.get("SELECT id FROM organization_invitations WHERE id=:id AND organization_id=:org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>:now",
      { ":id": id, ":org": organizationId, ":now": nowSeconds() });
    if (!invite) return result(409, { error: "invitation_not_active" });
    const revoked = await db.run("UPDATE organization_invitations SET revoked_at=:now,revoked_by_user_id=:actor WHERE id=:id AND organization_id=:org AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at>:now AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id=:org AND m.user_id=:actor AND m.role=:actorRole AND m.deleted_at IS NULL) RETURNING id",
      { ":now": nowSeconds(), ":actor": actor, ":id": id, ":org": organizationId, ":actorRole": role });
    if (revoked?.rows?.length !== 1) return result(409, { error: "invitation_not_active" });
    return { data: { revoked: true } };
  }
  if (route === "b2bTransferOwnership" && method === "POST") {
    if (role !== "owner") return result(403, { error: "insufficient_role" });
    const targetUserId = clean(body.targetUserId, 128);
    if (!validId(targetUserId) || targetUserId === actor) return result(400, { error: "invalid_ownership_transfer" });
    const target = await db.get("SELECT id, role FROM organization_memberships WHERE organization_id=:org AND user_id=:user AND deleted_at IS NULL",
      { ":org": organizationId, ":user": targetUserId });
    if (!target) return result(404, { error: "target_member_not_found" });
    const transferred = await db.run("UPDATE organizations SET owner_user_id=:target,updated_by_user_id=:actor,updated_at=:now WHERE id=:org AND owner_user_id=:actor AND EXISTS (SELECT 1 FROM organization_memberships WHERE organization_id=:org AND user_id=:target AND deleted_at IS NULL) AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id=:org AND m.user_id=:actor AND m.role=:actorRole AND m.deleted_at IS NULL) RETURNING id",
      { ":target": targetUserId, ":actor": actor, ":now": nowSeconds(), ":org": organizationId, ":actorRole": role });
    if (transferred?.rows?.length !== 1) return result(409, { error: "ownership_state_changed" });
    return { data: { transferred: true, newOwnerUserId: targetUserId } };
  }
  return result(501, { error: "endpoint_not_migrated" });
}
