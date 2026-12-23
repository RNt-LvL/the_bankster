import { db } from "sdk";

export default async function () {
  const suffix = crypto.randomUUID().replace(/-/g, "");
  const organizationId = "sqlite_smoke_org_" + suffix;
  const ownerId = "sqlite_smoke_owner_" + suffix;
  const nextOwnerId = "sqlite_smoke_next_" + suffix;
  const customerId = "sqlite_smoke_customer_" + suffix;
  const invoiceId = "sqlite_smoke_invoice_" + suffix;
  const invitationId = "sqlite_smoke_invite_" + suffix;
  const now = Math.floor(Date.now() / 1000);
  let failedDeleteWasBlocked = false;
  let failedInvoiceWithoutCustomerWasBlocked = false;
  try {
    await db.run(
      "INSERT INTO app_users (id,auth_subject,created_at,updated_at) VALUES (:id,:subject,:now,:now)",
      { ":id": ownerId, ":subject": "smoke:" + ownerId, ":now": now }
    );
    await db.run(
      "INSERT INTO app_users (id,auth_subject,created_at,updated_at) VALUES (:id,:subject,:now,:now)",
      { ":id": nextOwnerId, ":subject": "smoke:" + nextOwnerId, ":now": now }
    );
    await db.run(
      "INSERT INTO organizations (id,name,owner_user_id,created_at,updated_at) VALUES (:id,:name,:owner,:now,:now)",
      { ":id": organizationId, ":name": "SQLite trigger smoke", ":owner": ownerId, ":now": now }
    );
    const ownerMembership = await db.get(
      "SELECT role FROM organization_memberships WHERE organization_id=:org AND user_id=:user",
      { ":org": organizationId, ":user": ownerId }
    );
    if (ownerMembership?.role !== "owner") throw new Error("SMOKE_OWNER_MEMBERSHIP_FAILED");

    await db.run(
      "INSERT INTO business_customers (id,organization_id,name,email,created_by_user_id,created_at,updated_at) VALUES (:id,:org,'Smoke Customer',:email,:actor,:now,:now)",
      { ":id": customerId, ":org": organizationId, ":email": suffix + "@example.invalid", ":actor": ownerId, ":now": now }
    );
    await db.run(
      "INSERT INTO business_invoices (id,organization_id,customer_id,amount,currency,status,created_by_user_id,created_at,updated_at) VALUES (:id,:org,:customer,'1.25','TON','draft',:actor,:now,:now)",
      { ":id": invoiceId, ":org": organizationId, ":customer": customerId, ":actor": ownerId, ":now": now }
    );
    try {
      await db.run(
        "UPDATE business_customers SET deleted_at=:now,deleted_by_user_id=:actor WHERE id=:id AND organization_id=:org",
        { ":now": now, ":actor": ownerId, ":id": customerId, ":org": organizationId }
      );
    } catch (error) {
      if (String(error?.message ?? error).includes("customer_has_invoices")) failedDeleteWasBlocked = true;
      else throw error;
    }
    if (!failedDeleteWasBlocked) throw new Error("SMOKE_CUSTOMER_INVOICE_GUARD_FAILED");

    try {
      await db.run(
        "INSERT INTO business_invoices (id,organization_id,customer_id,amount,currency,status,created_by_user_id,created_at,updated_at) VALUES (:id,:org,'missing_customer','1.00','TON','draft',:actor,:now,:now)",
        { ":id": "invalid_" + invoiceId, ":org": organizationId, ":actor": ownerId, ":now": now }
      );
    } catch (error) {
      if (String(error?.message ?? error).includes("invoice_customer_not_found")) failedInvoiceWithoutCustomerWasBlocked = true;
      else throw error;
    }
    if (!failedInvoiceWithoutCustomerWasBlocked) throw new Error("SMOKE_INVOICE_CUSTOMER_GUARD_FAILED");

    await db.run(
      "INSERT INTO organization_invitations (id,organization_id,token_hash,role,created_by_user_id,created_at,expires_at) VALUES (:id,:org,:hash,'admin',:actor,:now,:expires)",
      { ":id": invitationId, ":org": organizationId, ":hash": suffix.padEnd(64, "a"), ":actor": ownerId, ":now": now, ":expires": now + 3600 }
    );
    await db.run(
      "UPDATE organization_invitations SET accepted_at=:now,accepted_by_user_id=:user WHERE id=:id AND organization_id=:org",
      { ":now": now, ":user": nextOwnerId, ":id": invitationId, ":org": organizationId }
    );
    const invitedMembership = await db.get(
      "SELECT role FROM organization_memberships WHERE organization_id=:org AND user_id=:user",
      { ":org": organizationId, ":user": nextOwnerId }
    );
    if (invitedMembership?.role !== "admin") throw new Error("SMOKE_INVITATION_TRIGGER_FAILED");

    await db.run(
      "UPDATE organizations SET owner_user_id=:next,updated_by_user_id=:actor,updated_at=:now WHERE id=:org",
      { ":next": nextOwnerId, ":actor": ownerId, ":now": now, ":org": organizationId }
    );
    const roles = await db.all(
      "SELECT user_id,role FROM organization_memberships WHERE organization_id=:org ORDER BY user_id",
      { ":org": organizationId }
    );
    if (roles.find((row) => row.user_id === ownerId)?.role !== "admin" ||
        roles.find((row) => row.user_id === nextOwnerId)?.role !== "owner") {
      throw new Error("SMOKE_OWNERSHIP_TRANSFER_TRIGGER_FAILED");
    }

    const audit = await db.get(
      "SELECT count(*) AS total FROM organization_audit_events WHERE organization_id=:org",
      { ":org": organizationId }
    );
    if (Number(audit?.total ?? 0) < 8) throw new Error("SMOKE_AUDIT_TRIGGER_FAILED");
    return { ok: true, ownerMembership: true, invitationMembership: true, ownershipTransfer: true,
      customerInvoiceGuard: true, invoiceCustomerGuard: failedInvoiceWithoutCustomerWasBlocked, auditEvents: Number(audit.total) };
  } finally {
    await db.run("DELETE FROM organization_audit_events WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM business_invoices WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM business_customers WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM organization_invitations WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM organization_memberships WHERE organization_id=:org", { ":org": organizationId });
    await db.run("DELETE FROM organizations WHERE id=:org", { ":org": organizationId });
    await db.run("DELETE FROM app_users WHERE id IN (:owner,:next)", { ":owner": ownerId, ":next": nextOwnerId });
  }
}
