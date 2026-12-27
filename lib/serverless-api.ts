import { getTelegramServerlessClient } from "./telegram-serverless.ts";

export type BanksterApiRequestInit = {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  signal?: AbortSignal;
  [key: string]: unknown;
};

const ENDPOINT_BY_PATH: Readonly<Record<string, string>> = Object.freeze({
  "/api/b2b/workspace": "b2bWorkspace",
  "/api/b2b/organizations": "b2bOrganizations",
  "/api/b2b/customers": "b2bCustomers",
  "/api/b2b/invoices": "b2bInvoices",
  "/api/b2b/audit": "b2bAudit",
  "/api/b2b/members": "b2bMembers",
  "/api/b2b/invitations": "b2bInvitations",
  "/api/b2b/invitations/accept": "b2bAcceptInvitation",
  "/api/b2b/ownership/transfer": "b2bTransferOwnership",
  "/api/b2b/migrate": "b2bMigrationImport",
  "/api/ton/testnet-observations": "tonTestnetObservations",
  "/api/ton/testnet-observations/check": "tonTestnetObservationCheck",
  "/api/ton/testnet-deposits": "tonTestnetDeposits"
});

export function resolveBanksterEndpoint(pathname: string): string | null {
  return ENDPOINT_BY_PATH[pathname] ?? null;
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

/**
 * Static Mini App API bridge. All application data calls go through one
 * Telegram Serverless endpoint; the server must derive identity exclusively
 * from ctx.initData.user and authorize every organization on the server.
 */
export async function banksterApiFetch(input: RequestInfo | URL, init: BanksterApiRequestInit = {}): Promise<Response> {
  const requestUrl = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url, window.location.origin);
  const endpoint = resolveBanksterEndpoint(requestUrl.pathname);
  if (!endpoint) return jsonResponse({ error: "endpoint_not_migrated" }, 501);
  if (init.signal?.aborted) return jsonResponse({ error: "request_aborted" }, 499);

  const client = getTelegramServerlessClient();
  if (!client) return jsonResponse({ error: "telegram_serverless_unavailable" }, 503);

  const method = (init.method ?? (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET")).toUpperCase();
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) {
    return jsonResponse({ error: "method_not_allowed" }, 405);
  }

  let body: unknown = null;
  if (typeof init.body === "string" && init.body.length) {
    try { body = JSON.parse(init.body) as unknown; }
    catch { return jsonResponse({ error: "invalid_json" }, 400); }
  } else if (init.body !== undefined && init.body !== null) {
    return jsonResponse({ error: "unsupported_request_body" }, 400);
  }

  try {
    const result = await client.call<unknown>(endpoint, {
      method,
      initData: (window as Window & { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData ?? "",
      query: Object.fromEntries(requestUrl.searchParams.entries()),
      body
    }, { signal: init.signal, timeoutMs: method === "GET" || endpoint === "b2bWorkspace" ? 15_000 : undefined });
    if (init.signal?.aborted) return jsonResponse({ error: "request_aborted" }, 499);
    if (result && typeof result === "object" && !Array.isArray(result)) {
      const record = result as Record<string, unknown>;
      if (typeof record.csv === "string") {
        return new Response(record.csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": typeof record.filename === "string" ? `attachment; filename="${record.filename.replace(/["\\\\]/g, "")}"` : 'attachment; filename="bankster-export.csv"',
            "Cache-Control": "no-store"
          }
        });
      }
      const status = typeof record.status === "number" && Number.isInteger(record.status) ? record.status : 200;
      const payload = "payload" in record ? record.payload : result;
      return jsonResponse(payload, status);
    }
    return jsonResponse(result, 200);
  } catch (error) {
    if (init.signal?.aborted) return jsonResponse({ error: "request_aborted" }, 499);
    const details = error && typeof error === "object"
      ? error as { type?: unknown; status?: unknown; parameters?: unknown; code?: unknown }
      : {};
    const parameters = details.parameters && typeof details.parameters === "object"
      ? details.parameters as { code?: unknown }
      : {};
    const diagnostic = {
      type: typeof details.type === "string" ? details.type.slice(0, 64)
        : error instanceof Error ? error.name.slice(0, 64) : "UNKNOWN",
      status: typeof details.status === "number" ? details.status : null,
      code: typeof parameters.code === "string" ? parameters.code.slice(0, 96)
        : typeof details.code === "string" ? details.code.slice(0, 96) : null
    };
    return jsonResponse({ error: "serverless_backend_unavailable", diagnostic }, 503);
  }
}
