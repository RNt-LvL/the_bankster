import {
  createOrganizationCustomer,
  updateOrganizationCustomer,
  deleteOrganizationCustomer,
  createOrganizationInvoice,
  voidOrganizationInvoice,
  listOrganizationAuditEvents,
  listOrganizationMembers,
  updateOrganizationMemberRole,
  removeOrganizationMember,
  transferOrganizationOwnership,
  listOrganizationCustomers,
  listOrganizationInvoices,
  type OrganizationDataRepository
} from "./b2b-data.ts";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "./telegram-session.ts";
import { isSameOriginRequest } from "./request-origin.ts";

const MAX_BODY_BYTES = 16 * 1024;

type RouteOptions = {
  repository: OrganizationDataRepository & { isAuthSessionActive?: (sessionId: string, telegramUserId: number) => Promise<boolean> };
  sessionSecret: string;
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" }
  });
}

async function readJson(request: Request): Promise<unknown | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(?:;|$)/i.test(contentType)) return null;
  const declaredLength = request.headers.get("content-length");
  if (declaredLength && (!/^\d+$/.test(declaredLength) || Number(declaredLength) > MAX_BODY_BYTES)) {
    throw new RangeError("BODY_TOO_LARGE");
  }
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new RangeError("BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

type SessionLookup =
  | { state: "active"; session: NonNullable<ReturnType<typeof verifyTelegramSessionToken>> }
  | { state: "invalid"; session: null }
  | { state: "unavailable"; session: null };

async function sessionFor(request: Request, secret: string, repository: RouteOptions["repository"]): Promise<SessionLookup> {
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = token ? verifyTelegramSessionToken(token, secret) : null;
  if (!session) return { state: "invalid", session: null };
  if (!repository.isAuthSessionActive) return { state: "unavailable", session: null };
  try {
    const active = await repository.isAuthSessionActive(session.sessionId, session.telegramUserId);
    return active ? { state: "active", session } : { state: "invalid", session: null };
  } catch {
    return { state: "unavailable", session: null };
  }
}

function csvCell(value: string): string {
  const first = value.trimStart()[0];
  const safe = first && "=+-@".includes(first) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

function auditCsvResponse(events: Array<{ id: string; actorUserId: string | null; eventType: string; subjectType: string; subjectId: string | null; createdAt: string }>): Response {
  const rows = [
    ["Event ID", "Occurred at (UTC)", "Event type", "Actor", "Subject type", "Subject ID"],
    ...events.map((event) => [event.id, event.createdAt, event.eventType, event.actorUserId ? "Telegram member" : "System", event.subjectType, event.subjectId ?? ""])
  ];
  const csv = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
  const filename = "the-bankster-audit-" + new Date().toISOString().slice(0, 10) + ".csv";
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="' + filename + '"',
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
      Vary: "Cookie"
    }
  });
}
function resultResponse(result: { ok: true; value: unknown } | { ok: false; status: number; reason: string }, created = false): Response {
  return result.ok ? json({ data: result.value }, created ? 201 : 200) : json({ error: result.reason }, result.status);
}

/** Creates same-origin, no-store B2B route handlers. Repository must be constructed server-side. */
export function createB2BRouteHandlers({ repository, sessionSecret }: RouteOptions) {
  if (Buffer.byteLength(sessionSecret, "utf8") < 32) throw new Error("AUTH_SESSION_SECRET_TOO_WEAK");

  async function handle(request: Request, kind: "customers" | "invoices" | "audit" | "members" | "ownership"): Promise<Response> {
    const allowedMethod = kind === "ownership" ? request.method === "POST" : kind === "members" || kind === "invoices" || kind === "customers"
      ? request.method === "GET" || request.method === "PATCH" || ((kind === "invoices" || kind === "customers") && request.method === "POST") || ((kind === "customers" || kind === "members") && request.method === "DELETE")
      : request.method === "GET";
    if (!allowedMethod) return json({ error: "method_not_allowed" }, 405);
    if (request.method !== "GET" && !isSameOriginRequest(request)) return json({ error: "invalid_origin" }, 403);

    const url = new URL(request.url);
    const organizationId = url.searchParams.get("organizationId") ?? "";
    const sessionLookup = await sessionFor(request, sessionSecret, repository);
    if (sessionLookup.state === "unavailable") return json({ error: "service_unavailable" }, 503);
    const session = sessionLookup.session;
    if (request.method === "GET") {
      try {
        const auditCsv = kind === "audit" && url.searchParams.get("format") === "csv";
        const result = kind === "customers"
          ? await listOrganizationCustomers(session, organizationId, repository)
          : kind === "invoices"
            ? await listOrganizationInvoices(session, organizationId, repository)
            : kind === "audit"
              ? await listOrganizationAuditEvents(session, organizationId, repository, auditCsv ? 1000 : 100)
              : await listOrganizationMembers(session, organizationId, repository);
        return auditCsv && result.ok ? auditCsvResponse(result.value as Array<{ id: string; actorUserId: string | null; eventType: string; subjectType: string; subjectId: string | null; createdAt: string }>) : resultResponse(result);
      } catch {
        return json({ error: "service_unavailable" }, 503);
      }
    }

    let body: unknown;
    try {
      body = await readJson(request);
    } catch (error) {
      if (error instanceof RangeError && error.message === "BODY_TOO_LARGE") return json({ error: "payload_too_large" }, 413);
      return json({ error: "invalid_request_body" }, 400);
    }
    if (body === null) return json({ error: "invalid_json" }, 400);
    try {
      const result = kind === "ownership"
        ? await transferOrganizationOwnership(session, organizationId, body, repository)
        : kind === "members" && request.method === "DELETE"
        ? await removeOrganizationMember(session, organizationId, body, repository)
        : kind === "members"
          ? await updateOrganizationMemberRole(session, organizationId, body, repository)
          : kind === "customers" && request.method === "DELETE"
            ? await deleteOrganizationCustomer(session, organizationId, body, repository)
            : kind === "invoices" && request.method === "PATCH"
          ? await voidOrganizationInvoice(session, organizationId, (body as Record<string, unknown>).invoiceId, repository)
          : kind === "customers" && request.method === "PATCH"
            ? await updateOrganizationCustomer(session, organizationId, body, repository)
            : kind === "customers"
              ? await createOrganizationCustomer(session, organizationId, body, repository)
              : await createOrganizationInvoice(session, organizationId, body, repository);
      return resultResponse(result, request.method === "POST" && result.ok);
    } catch {
      return json({ error: "service_unavailable" }, 503);
    }
  }

  return {
    customers(request: Request) { return handle(request, "customers"); },
    invoices(request: Request) { return handle(request, "invoices"); },
    audit(request: Request) { return handle(request, "audit"); },
    members(request: Request) { return handle(request, "members"); },
    ownership(request: Request) { return handle(request, "ownership"); }
  };
}
