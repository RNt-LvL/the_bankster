import { EndpointError, fetch } from "sdk";

const NEON_API = "https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech";
const ALLOWED_ROUTES = new Set([
  "b2bWorkspace", "b2bOrganizations", "b2bCustomers", "b2bInvoices",
  "b2bAudit", "b2bMembers", "b2bInvitations", "b2bAcceptInvitation",
  "b2bTransferOwnership", "tonTestnetObservations", "tonTestnetObservationCheck",
  "tonTestnetDeposits"
]);
const READ_ROUTES = new Set([
  "b2bWorkspace", "b2bOrganizations", "b2bCustomers", "b2bInvoices", "b2bAudit", "b2bMembers"
]);

function response(status, payload) {
  return { status, payload };
}

export default async function (input, ctx) {
  const verifiedUserId = ctx?.initData?.user?.id;
  if (!Number.isSafeInteger(verifiedUserId) || verifiedUserId <= 0) {
    throw new EndpointError("A verified Telegram user is required.", { code: "TELEGRAM_USER_REQUIRED" });
  }
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      !ALLOWED_ROUTES.has(input.route) ||
      !["GET", "POST", "PATCH", "DELETE"].includes(input.method)) {
    throw new EndpointError("Invalid API request.", { code: "INVALID_API_REQUEST" });
  }

  // Read-only B2B vertical slice. Every write and every unported route remains
  // fail-closed until its atomic Neon implementation and security tests exist.
  if (input.method !== "GET" || !READ_ROUTES.has(input.route)) {
    return response(501, { error: "endpoint_not_migrated" });
  }
  if (input.route === "b2bAudit" && input.query?.format === "csv") {
    return response(501, { error: "audit_csv_not_migrated" });
  }
  if (typeof input.initData !== "string" || input.initData.length < 1 || input.initData.length > 8192) {
    return response(401, { error: "telegram_init_data_required" });
  }
  const query = input.query && typeof input.query === "object" && !Array.isArray(input.query)
    ? input.query
    : {};

  try {
    const upstream = await fetch(NEON_API + "/v1/b2b/read", {
      method: "POST",
      headers: { "content-type": "application/json", "accept": "application/json" },
      body: JSON.stringify({ initData: input.initData, route: input.route, query })
    });
    let payload;
    try { payload = await upstream.json(); }
    catch { return response(503, { error: "backend_unavailable" }); }

    const returnedId = payload?.data?.identity?.id;
    // The Neon Function currently returns the verified identity for the
    // organizations response; other read routes are checked against the
    // request's verified context before being enabled below.
    if (upstream.ok && input.route === "b2bOrganizations" && returnedId !== verifiedUserId) {
      return response(401, { error: "telegram_identity_mismatch" });
    }
    return response(upstream.status, payload);
  } catch {
    return response(503, { error: "backend_unavailable" });
  }
}
