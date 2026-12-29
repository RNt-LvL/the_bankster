const ROLE_ACTIONS = Object.freeze({
  owner: Object.freeze(["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"]),
  admin: Object.freeze(["read", "manage_customers", "manage_invoices", "manage_members"]),
  accountant: Object.freeze(["read", "manage_invoices"]),
  viewer: Object.freeze(["read"])
});

export function getVerifiedTelegramUserId(ctx) {
  const id = ctx?.initData?.user?.id;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function getOrganizationRolePermissions(role) {
  return ROLE_ACTIONS[role] ?? Object.freeze([]);
}

export function isOrganizationRole(role) {
  return Object.prototype.hasOwnProperty.call(ROLE_ACTIONS, role);
}

export function canPerformOrganizationAction(role, action) {
  return typeof action === "string" && getOrganizationRolePermissions(role).includes(action);
}

export function validateOrganizationSelector(value) {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
}

/**
 * Membership and role must come from a trusted server-side repository lookup.
 * Never pass a browser-provided Telegram ID or role into this helper.
 */
export async function resolveOrganizationAccess(ctx, organizationId, action, repository) {
  const telegramUserId = getVerifiedTelegramUserId(ctx);
  if (telegramUserId === null) return { allowed: false, status: 401, reason: "unauthenticated" };
  if (!validateOrganizationSelector(organizationId)) {
    return { allowed: false, status: 400, reason: "invalid_organization" };
  }
  if (!["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"].includes(action)) {
    return { allowed: false, status: 400, reason: "invalid_action" };
  }
  const membership = await repository.findTelegramMembership(telegramUserId, organizationId);
  if (!membership || !isOrganizationRole(membership.role)) {
    return { allowed: false, status: 404, reason: "organization_not_found" };
  }
  if (!canPerformOrganizationAction(membership.role, action)) {
    return { allowed: false, status: 403, reason: "insufficient_role" };
  }
  return {
    allowed: true,
    telegramUserId,
    organizationId,
    userId: membership.userId,
    role: membership.role
  };
}

export function matchesVerifiedTelegramIdentity(ctx, payload) {
  const verifiedUserId = getVerifiedTelegramUserId(ctx);
  return verifiedUserId !== null && payload?.identity?.telegramUserId === verifiedUserId;
}
