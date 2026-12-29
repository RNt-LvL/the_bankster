export const ROLE_ACTIONS = Object.freeze({
  owner: Object.freeze(["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"]),
  admin: Object.freeze(["read", "manage_customers", "manage_invoices", "manage_members"]),
  accountant: Object.freeze(["read", "manage_invoices"]),
  viewer: Object.freeze(["read"])
});

export function canPerformOrganizationAction(role, action) {
  return ROLE_ACTIONS[role]?.includes(action) === true;
}
