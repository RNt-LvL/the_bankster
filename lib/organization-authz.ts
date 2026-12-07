import type { TelegramSession } from "./telegram-session.ts";

export type OrganizationRole = "owner" | "admin" | "accountant" | "viewer";
export type OrganizationAction =
  | "read"
  | "manage_customers"
  | "manage_invoices"
  | "manage_members"
  | "transfer_ownership";

export interface OrganizationAuthorizationRepository {
  /** Resolve only identities created by the trusted server after Telegram verification. */
  findAppUserIdByAuthSubject(authSubject: string, organizationId: string): Promise<string | null>;
  /** Must query by BOTH organization_id and user_id; never accept a client-supplied role. */
  findMembershipRole(organizationId: string, userId: string): Promise<OrganizationRole | null>;
}

export type OrganizationAuthorizationResult =
  | { allowed: true; userId: string; organizationId: string; role: OrganizationRole }
  | { allowed: false; reason: "unauthenticated" | "invalid_organization" | "not_a_member" | "insufficient_role" | "identity_unlinked" };

const ROLE_PERMISSIONS: Record<OrganizationRole, readonly OrganizationAction[]> = {
  owner: ["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"],
  admin: ["read", "manage_customers", "manage_invoices", "manage_members"],
  accountant: ["read", "manage_invoices"],
  viewer: ["read"]
};

function isValidSession(session: TelegramSession | null, nowSeconds: number): session is TelegramSession {
  return Boolean(
    session &&
    Number.isSafeInteger(session.telegramUserId) &&
    session.telegramUserId > 0 &&
    Number.isSafeInteger(session.issuedAt) &&
    Number.isSafeInteger(session.expiresAt) &&
    session.expiresAt > nowSeconds &&
    session.expiresAt > session.issuedAt &&
    session.expiresAt - session.issuedAt <= 86_400 &&
    session.issuedAt <= nowSeconds + 30
  );
}

/**
 * Authorizes one organization action using a previously verified server session.
 * The organization ID is only a lookup selector: membership and role always come
 * from the server repository. Never pass client-provided role/user IDs here.
 */
export async function authorizeOrganizationAction(
  session: TelegramSession | null,
  organizationId: string,
  action: OrganizationAction,
  repository: OrganizationAuthorizationRepository,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<OrganizationAuthorizationResult> {
  if (!isValidSession(session, nowSeconds)) return { allowed: false, reason: "unauthenticated" };
  if (
    typeof organizationId !== "string" ||
    organizationId.length < 1 ||
    organizationId.length > 128 ||
    organizationId.trim() !== organizationId ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(organizationId) ||
    !["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"].includes(action)
  ) return { allowed: false, reason: "invalid_organization" };

  const authSubject = `telegram:${session.telegramUserId}`;
  const userId = await repository.findAppUserIdByAuthSubject(authSubject, organizationId);
  if (!userId) return { allowed: false, reason: "identity_unlinked" };

  const role = await repository.findMembershipRole(organizationId, userId);
  if (!role) return { allowed: false, reason: "not_a_member" };
  if (!ROLE_PERMISSIONS[role]?.includes(action)) return { allowed: false, reason: "insufficient_role" };

  return { allowed: true, userId, organizationId, role };
}
