/**
 * Initial Telegram Serverless database schema for Bankster B2B.
 *
 * This is a staged schema declaration only. The Neon-backed API remains the
 * active source of truth until data export/import, route parity, and rollback
 * checks are complete. Telegram Serverless has no foreign-key enforcement, so
 * every relationship is validated in endpoint code and every tenant query
 * must include organizationId.
 */
import {
  table, text, integer, json, index, uniqueIndex, check, sql
} from "sdk/db";

const createdAt = () => integer("created_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`);
const updatedAt = () => integer("updated_at", { mode: "timestamp" }).notNull().default(sql`(unixepoch())`);

export const appUsers = table("app_users", {
  id: text("id").primaryKey(),
  authSubject: text("auth_subject").notNull(),
  email: text("email"),
  displayName: text("display_name"),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  authSubjectUnique: uniqueIndex("app_users_auth_subject_uq").on(t.authSubject)
}));

export const organizations = table("organizations", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerUserId: text("owner_user_id").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  nameLength: check("organizations_name_length", sql`length(trim(${t.name})) between 1 and 160`),
  ownerIdx: index("organizations_owner_idx").on(t.ownerUserId)
}));

export const organizationMemberships = table("organization_memberships", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  userId: text("user_id").notNull(),
  role: text("role").notNull(),
  invitedByUserId: text("invited_by_user_id"),
  joinedAt: integer("joined_at", { mode: "timestamp" }),
  createdAt: createdAt()
}, (t) => ({
  membershipUnique: uniqueIndex("organization_memberships_org_user_uq").on(t.organizationId, t.userId),
  roleCheck: check("organization_memberships_role_check", sql`${t.role} in ('owner', 'admin', 'accountant', 'viewer')`),
  userIdx: index("organization_memberships_user_idx").on(t.userId)
}));

export const businessCustomers = table("business_customers", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  createdByUserId: text("created_by_user_id").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  emailUnique: uniqueIndex("business_customers_org_email_uq").on(t.organizationId, sql`lower(${t.email})`),
  nameLength: check("business_customers_name_length", sql`length(trim(${t.name})) between 1 and 200`),
  emailLength: check("business_customers_email_length", sql`length(trim(${t.email})) between 3 and 320`),
  organizationCreatedIdx: index("business_customers_org_created_idx").on(t.organizationId, t.createdAt)
}));

export const businessInvoices = table("business_invoices", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  customerId: text("customer_id").notNull(),
  amount: text("amount").notNull(),
  currency: text("currency").notNull(),
  status: text("status").notNull().default("draft"),
  description: text("description"),
  dueDate: text("due_date"),
  createdByUserId: text("created_by_user_id").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
}, (t) => ({
  currencyCheck: check("business_invoices_currency_check", sql`${t.currency} in ('USDT', 'TON')`),
  statusCheck: check("business_invoices_status_check", sql`${t.status} in ('draft', 'void')`),
  amountCheck: check("business_invoices_amount_check", sql`length(${t.amount}) between 1 and 40`),
  descriptionLength: check("business_invoices_description_length", sql`${t.description} is null or length(${t.description}) <= 2000`),
  organizationCreatedIdx: index("business_invoices_org_created_idx").on(t.organizationId, t.createdAt),
  organizationCustomerIdx: index("business_invoices_org_customer_idx").on(t.organizationId, t.customerId)
}));

export const organizationAuditEvents = table("organization_audit_events", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  actorUserId: text("actor_user_id"),
  eventType: text("event_type").notNull(),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id"),
  metadata: json("metadata").notNull().default({}),
  createdAt: createdAt()
}, (t) => ({
  eventTypeLength: check("organization_audit_event_type_length", sql`length(${t.eventType}) between 1 and 100`),
  subjectTypeLength: check("organization_audit_subject_type_length", sql`length(${t.subjectType}) between 1 and 60`),
  organizationCreatedIdx: index("organization_audit_events_org_created_idx").on(t.organizationId, t.createdAt)
}));

export const organizationInvitations = table("organization_invitations", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  role: text("role").notNull(),
  createdByUserId: text("created_by_user_id").notNull(),
  createdAt: createdAt(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  acceptedAt: integer("accepted_at", { mode: "timestamp" }),
  acceptedByUserId: text("accepted_by_user_id"),
  revokedAt: integer("revoked_at", { mode: "timestamp" })
}, (t) => ({
  tokenHashUnique: uniqueIndex("organization_invitations_token_hash_uq").on(t.tokenHash),
  roleCheck: check("organization_invitations_role_check", sql`${t.role} in ('admin', 'accountant', 'viewer')`),
  tokenHashLength: check("organization_invitations_token_hash_length", sql`length(${t.tokenHash}) = 64`),
  organizationCreatedIdx: index("organization_invitations_org_created_idx").on(t.organizationId, t.createdAt)
}));
