import {
  authorizeOrganizationAction,
  type OrganizationAuthorizationRepository,
  type OrganizationAuthorizationResult
} from "./organization-authz.ts";
import type { TelegramSession } from "./telegram-session.ts";

export type BusinessCustomer = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
};

export type BusinessInvoice = {
  id: string;
  customerId: string;
  amount: string;
  currency: "USDT" | "TON";
  status: "draft" | "void";
  description: string | null;
  dueDate: string | null;
  createdAt: string;
};

export type OrganizationMember = {
  userId: string;
  displayName: string | null;
  email: string | null;
  role: "owner" | "admin" | "accountant" | "viewer";
  joinedAt: string | null;
};

export type OrganizationAuditEvent = {
  id: string;
  actorUserId: string | null;
  eventType: string;
  subjectType: string;
  subjectId: string | null;
  createdAt: string;
};

export type NewBusinessCustomer = { name: string; email: string };
export type NewBusinessInvoice = {
  customerId: string;
  amount: string;
  currency: "USDT" | "TON";
  description?: string | null;
  dueDate?: string | null;
};

export interface OrganizationDataRepository extends OrganizationAuthorizationRepository {
  listAuditEvents(organizationId: string, limit?: number): Promise<OrganizationAuditEvent[]>;
  listMembers(organizationId: string): Promise<OrganizationMember[]>;
  updateMemberRole(
    organizationId: string,
    targetUserId: string,
    actorUserId: string,
    actorRole: "owner" | "admin",
    role: "admin" | "accountant" | "viewer"
  ): Promise<OrganizationMember | null>;
  removeMember(organizationId: string, targetUserId: string, actorUserId: string, actorRole: "owner" | "admin"): Promise<boolean>;
  transferOwnership?(organizationId: string, actorUserId: string, targetUserId: string): Promise<boolean>;
  listCustomers(organizationId: string): Promise<BusinessCustomer[]>;
  createCustomer(organizationId: string, createdByUserId: string, input: NewBusinessCustomer): Promise<BusinessCustomer>;
  updateCustomer(organizationId: string, actorUserId: string, customerId: string, input: NewBusinessCustomer): Promise<BusinessCustomer | null>;
  deleteCustomer(organizationId: string, actorUserId: string, customerId: string): Promise<boolean>;
  listInvoices(organizationId: string): Promise<BusinessInvoice[]>;
  createInvoice(organizationId: string, createdByUserId: string, input: NewBusinessInvoice): Promise<BusinessInvoice>;
  voidInvoice(organizationId: string, actorUserId: string, invoiceId: string): Promise<BusinessInvoice | null>;
}

export type B2BResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 400 | 401 | 403 | 404 | 409 | 503; reason: string };

function invalid(reason: string): B2BResult<never> {
  return { ok: false, status: 400, reason };
}

function authFailure(result: OrganizationAuthorizationResult): B2BResult<never> {
  if (result.allowed) throw new Error("Expected denied authorization result");
  if (result.reason === "unauthenticated") return { ok: false, status: 401, reason: result.reason };
  if (result.reason === "not_a_member" || result.reason === "identity_unlinked") {
    return { ok: false, status: 404, reason: "organization_not_found" };
  }
  return { ok: false, status: 403, reason: result.reason };
}

function normalizeCustomer(input: unknown): NewBusinessCustomer | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "name" && key !== "email")) return null;
  if (typeof value.name !== "string" || typeof value.email !== "string") return null;
  const name = value.name.trim();
  const email = value.email.trim().toLowerCase();
  if (name.length < 1 || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  if (email.length < 3 || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { name, email };
}

function normalizeInvoice(input: unknown): NewBusinessInvoice | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["customerId", "amount", "currency", "description", "dueDate"].includes(key))) return null;
  if (
    typeof value.customerId !== "string" ||
    value.customerId.length < 1 ||
    value.customerId.length > 128 ||
    value.customerId.trim() !== value.customerId ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value.customerId)
  ) return null;
  if (typeof value.amount !== "string" || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,9})?$/.test(value.amount)) return null;
  const [whole, fraction = ""] = value.amount.split(".");
  const nano = BigInt(whole) * 1_000_000_000n + BigInt((fraction + "000000000").slice(0, 9));
  if (nano <= 0n || nano > 1_000_000_000_000n * 1_000_000_000n) return null;
  if (value.currency !== "USDT" && value.currency !== "TON") return null;
  if (value.description !== undefined && value.description !== null && typeof value.description !== "string") return null;
  const description = typeof value.description === "string" ? value.description.trim() : null;
  if (description !== null && (description.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(description))) return null;
  if (value.dueDate !== undefined && value.dueDate !== null && typeof value.dueDate !== "string") return null;
  const dueDate = typeof value.dueDate === "string" ? value.dueDate : null;
  if (dueDate !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
    const year = Number(dueDate.slice(0, 4));
    const month = Number(dueDate.slice(5, 7));
    const day = Number(dueDate.slice(8, 10));
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]) return null;
  }
  return { customerId: value.customerId, amount: value.amount, currency: value.currency, description, dueDate };
}

async function authorize(
  session: TelegramSession | null,
  organizationId: string,
  action: "read" | "manage_customers" | "manage_invoices" | "manage_members",
  repository: OrganizationDataRepository
) {
  return authorizeOrganizationAction(session, organizationId, action, repository);
}

export async function updateOrganizationMemberRole(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<OrganizationMember>> {
  const access = await authorize(session, organizationId, "manage_members", repository);
  if (!access.allowed) return authFailure(access);
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid("invalid_member_role");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "userId" && key !== "role")) return invalid("invalid_member_role");
  if (typeof value.userId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.userId)) return invalid("invalid_member_role");
  if (value.role !== "admin" && value.role !== "accountant" && value.role !== "viewer") return invalid("invalid_member_role");
  if (value.userId === access.userId) return { ok: false, status: 400, reason: "cannot_change_own_role" };
  if (access.role !== "owner" && access.role !== "admin") {
    return { ok: false, status: 403, reason: "insufficient_role" };
  }
  try {
    const member = await repository.updateMemberRole(
      access.organizationId, value.userId, access.userId, access.role, value.role
    );
    return member
      ? { ok: true, value: member }
      : { ok: false, status: 404, reason: "member_not_found_or_not_editable" };
  } catch (error) {
    if (error instanceof Error && error.message === "INSUFFICIENT_MEMBER_ROLE") {
      return { ok: false, status: 403, reason: "insufficient_role" };
    }
    throw error;
  }
}

export async function removeOrganizationMember(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<{ removed: true }>> {
  const access = await authorize(session, organizationId, "manage_members", repository);
  if (!access.allowed) return authFailure(access);
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid("invalid_member");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "userId") ||
      typeof value.userId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.userId)) return invalid("invalid_member");
  if (value.userId === access.userId) return { ok: false, status: 400, reason: "cannot_remove_self" };
  if (access.role !== "owner" && access.role !== "admin") return { ok: false, status: 403, reason: "insufficient_role" };
  try {
    const removed = await repository.removeMember(access.organizationId, value.userId, access.userId, access.role);
    return removed ? { ok: true, value: { removed: true } } : { ok: false, status: 404, reason: "member_not_found_or_not_removable" };
  } catch (error) {
    if (error instanceof Error && error.message === "INSUFFICIENT_MEMBER_ROLE") return { ok: false, status: 403, reason: "insufficient_role" };
    throw error;
  }
}

export async function transferOrganizationOwnership(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<{ transferred: true; newOwnerUserId: string }>> {
  const access = await authorizeOrganizationAction(session, organizationId, "transfer_ownership", repository);
  if (!access.allowed) return authFailure(access);
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid("invalid_ownership_transfer");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "targetUserId") ||
      typeof value.targetUserId !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.targetUserId)) {
    return invalid("invalid_ownership_transfer");
  }
  if (value.targetUserId === access.userId) return invalid("cannot_transfer_ownership_to_self");
  if (!repository.transferOwnership) return { ok: false, status: 503, reason: "ownership_transfer_unavailable" };
  const transferred = await repository.transferOwnership(access.organizationId, access.userId, value.targetUserId);
  return transferred
    ? { ok: true, value: { transferred: true, newOwnerUserId: value.targetUserId } }
    : { ok: false, status: 404, reason: "target_member_not_found" };
}

export async function listOrganizationMembers(
  session: TelegramSession | null,
  organizationId: string,
  repository: OrganizationDataRepository
): Promise<B2BResult<OrganizationMember[]>> {
  const access = await authorize(session, organizationId, "read", repository);
  if (!access.allowed) return authFailure(access);
  return { ok: true, value: await repository.listMembers(access.organizationId) };
}

export async function listOrganizationAuditEvents(
  session: TelegramSession | null,
  organizationId: string,
  repository: OrganizationDataRepository,
  limit = 100
): Promise<B2BResult<OrganizationAuditEvent[]>> {
  const access = await authorize(session, organizationId, "read", repository);
  if (!access.allowed) return authFailure(access);
  return { ok: true, value: await repository.listAuditEvents(access.organizationId, Math.min(1000, Math.max(1, Math.trunc(limit)))) };
}

export async function listOrganizationCustomers(
  session: TelegramSession | null,
  organizationId: string,
  repository: OrganizationDataRepository
): Promise<B2BResult<BusinessCustomer[]>> {
  const access = await authorize(session, organizationId, "read", repository);
  if (!access.allowed) return authFailure(access);
  return { ok: true, value: await repository.listCustomers(access.organizationId) };
}

export async function createOrganizationCustomer(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<BusinessCustomer>> {
  const access = await authorize(session, organizationId, "manage_customers", repository);
  if (!access.allowed) return authFailure(access);
  const customer = normalizeCustomer(input);
  if (!customer) return invalid("invalid_customer");
  try {
    return { ok: true, value: await repository.createCustomer(access.organizationId, access.userId, customer) };
  } catch (error) {
    if (error instanceof Error && error.message === "CUSTOMER_EMAIL_CONFLICT") {
      return { ok: false, status: 400, reason: "customer_email_conflict" };
    }
    if (error instanceof Error && error.message === "INSUFFICIENT_CUSTOMER_ROLE") {
      return { ok: false, status: 403, reason: "insufficient_role" };
    }
    throw error;
  }
}

export async function updateOrganizationCustomer(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<BusinessCustomer>> {
  const access = await authorize(session, organizationId, "manage_customers", repository);
  if (!access.allowed) return authFailure(access);
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid("invalid_customer");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => !["customerId", "name", "email"].includes(key))) return invalid("invalid_customer");
  if (typeof value.customerId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.customerId)) return invalid("invalid_customer");
  const customer = normalizeCustomer({ name: value.name, email: value.email });
  if (!customer) return invalid("invalid_customer");
  try {
    const updated = await repository.updateCustomer(access.organizationId, access.userId, value.customerId, customer);
    return updated ? { ok: true, value: updated } : { ok: false, status: 404, reason: "customer_not_found" };
  } catch (error) {
    if (error instanceof Error && error.message === "CUSTOMER_EMAIL_CONFLICT") return { ok: false, status: 400, reason: "customer_email_conflict" };
    if (error instanceof Error && error.message === "INSUFFICIENT_CUSTOMER_ROLE") return { ok: false, status: 403, reason: "insufficient_role" };
    throw error;
  }
}

export async function deleteOrganizationCustomer(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<{ deleted: true }>> {
  const access = await authorize(session, organizationId, "manage_customers", repository);
  if (!access.allowed) return authFailure(access);
  if (typeof input !== "object" || input === null || Array.isArray(input)) return invalid("invalid_customer");
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "customerId") ||
      typeof value.customerId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.customerId)) return invalid("invalid_customer");
  try {
    const deleted = await repository.deleteCustomer(access.organizationId, access.userId, value.customerId);
    return deleted ? { ok: true, value: { deleted: true } } : { ok: false, status: 404, reason: "customer_not_found" };
  } catch (error) {
    if (error instanceof Error && error.message === "CUSTOMER_HAS_INVOICES") return { ok: false, status: 409, reason: "customer_has_invoices" };
    if (error instanceof Error && error.message === "INSUFFICIENT_CUSTOMER_ROLE") return { ok: false, status: 403, reason: "insufficient_role" };
    throw error;
  }
}

export async function listOrganizationInvoices(
  session: TelegramSession | null,
  organizationId: string,
  repository: OrganizationDataRepository
): Promise<B2BResult<BusinessInvoice[]>> {
  const access = await authorize(session, organizationId, "read", repository);
  if (!access.allowed) return authFailure(access);
  return { ok: true, value: await repository.listInvoices(access.organizationId) };
}

export async function voidOrganizationInvoice(
  session: TelegramSession | null,
  organizationId: string,
  invoiceId: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<BusinessInvoice>> {
  const access = await authorize(session, organizationId, "manage_invoices", repository);
  if (!access.allowed) return authFailure(access);
  if (typeof invoiceId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(invoiceId)) {
    return invalid("invalid_invoice_id");
  }
  try {
    const invoice = await repository.voidInvoice(access.organizationId, access.userId, invoiceId);
    return invoice
      ? { ok: true, value: invoice }
      : { ok: false, status: 404, reason: "invoice_not_found_or_not_draft" };
  } catch (error) {
    if (error instanceof Error && error.message === "INSUFFICIENT_INVOICE_ROLE") {
      return { ok: false, status: 403, reason: "insufficient_role" };
    }
    throw new Error("INVOICE_VOID_FAILED");
  }
}

export async function createOrganizationInvoice(
  session: TelegramSession | null,
  organizationId: string,
  input: unknown,
  repository: OrganizationDataRepository
): Promise<B2BResult<BusinessInvoice>> {
  const access = await authorize(session, organizationId, "manage_invoices", repository);
  if (!access.allowed) return authFailure(access);
  const invoice = normalizeInvoice(input);
  if (!invoice) return invalid("invalid_invoice");
  try {
    return { ok: true, value: await repository.createInvoice(access.organizationId, access.userId, invoice) };
  } catch (error) {
    if (error instanceof Error && error.message === "CUSTOMER_NOT_IN_ORGANIZATION") {
      return { ok: false, status: 404, reason: "customer_not_found" };
    }
    if (error instanceof Error && error.message === "INSUFFICIENT_INVOICE_ROLE") {
      return { ok: false, status: 403, reason: "insufficient_role" };
    }
    throw error;
  }
}
