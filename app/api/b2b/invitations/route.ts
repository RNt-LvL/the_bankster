import { randomBytes, createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { authorizeOrganizationAction } from "../../../../lib/organization-authz.ts";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session.ts";
import { isSameOriginRequest } from "../../../../lib/request-origin.ts";
import { readBoundedJson } from "../../../../lib/bounded-json.ts";
import { getB2BRepository } from "../../../../lib/b2b-db.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return json({ error: "invalid_origin" }, 403);
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || !process.env.DATABASE_URL) return json({ error: "storage_not_configured" }, 503);
  const cookie = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = cookie ? verifyTelegramSessionToken(cookie, secret) : null;
  if (!session) return json({ error: "unauthenticated" }, 401);
  const parsedBody = await readBoundedJson(request, 4096);
  if (!parsedBody.ok) {
    return parsedBody.reason === "too_large"
      ? json({ error: "payload_too_large" }, 413)
      : json({ error: "invalid_json" }, 400);
  }
  const body = parsedBody.value;
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_invitation" }, 400);
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some((key) => key !== "organizationId" && key !== "role")) return json({ error: "invalid_invitation" }, 400);
  if (typeof input.organizationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.organizationId)) return json({ error: "invalid_invitation" }, 400);
  if (input.role !== "admin" && input.role !== "accountant" && input.role !== "viewer") return json({ error: "invalid_invitation" }, 400);
  try {
    const repository = getB2BRepository();
    const access = await authorizeOrganizationAction(session, input.organizationId, "manage_members", repository);
    if (!access.allowed) return json({ error: access.reason === "unauthenticated" ? "unauthenticated" : "forbidden" }, access.reason === "unauthenticated" ? 401 : 403);
    if (access.role === "admin" && input.role === "admin") return json({ error: "insufficient_role" }, 403);
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const invitation = await repository.createOrganizationInvitation(access.organizationId, access.userId, access.role as "owner" | "admin", input.role, tokenHash, expiresAt);
    return json({ data: { id: invitation.id, role: invitation.role, expiresAt: invitation.expiresAt, token } }, 201);
  } catch (error) {
    if (error instanceof Error && error.message === "INVITATION_LIMIT_REACHED") return json({ error: "invitation_limit_reached" }, 429);
    if (error instanceof Error && (error.message === "INVITATION_ROLE_NOT_ALLOWED" || error.message === "INVITATION_PERMISSION_CHANGED")) return json({ error: "forbidden" }, 403);
    return json({ error: "service_unavailable" }, 503);
  }
}

export async function GET(request: NextRequest) {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || !process.env.DATABASE_URL) return json({ error: "storage_not_configured" }, 503);
  const cookie = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = cookie ? verifyTelegramSessionToken(cookie, secret) : null;
  if (!session) return json({ error: "unauthenticated" }, 401);
  const organizationId = request.nextUrl.searchParams.get("organizationId") ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(organizationId)) return json({ error: "invalid_organization" }, 400);
  try {
    const repository = getB2BRepository();
    const access = await authorizeOrganizationAction(session, organizationId, "manage_members", repository);
    if (!access.allowed) return json({ error: access.reason === "unauthenticated" ? "unauthenticated" : "forbidden" }, access.reason === "unauthenticated" ? 401 : 403);
    const invitations = await repository.listOrganizationInvitations(access.organizationId);
    return json({ data: invitations });
  } catch {
    return json({ error: "service_unavailable" }, 503);
  }
}

export async function DELETE(request: NextRequest) {
  if (!isSameOriginRequest(request)) return json({ error: "invalid_origin" }, 403);
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || !process.env.DATABASE_URL) return json({ error: "storage_not_configured" }, 503);
  const cookie = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = cookie ? verifyTelegramSessionToken(cookie, secret) : null;
  if (!session) return json({ error: "unauthenticated" }, 401);
  const parsedBody = await readBoundedJson(request, 4096);
  if (!parsedBody.ok) {
    return parsedBody.reason === "too_large"
      ? json({ error: "payload_too_large" }, 413)
      : json({ error: "invalid_json" }, 400);
  }
  const body = parsedBody.value;
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_invitation" }, 400);
  const input = body as Record<string, unknown>;
  if (Object.keys(input).some((key) => key !== "organizationId" && key !== "invitationId")) return json({ error: "invalid_invitation" }, 400);
  if (typeof input.organizationId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.organizationId) ||
      typeof input.invitationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.invitationId)) {
    return json({ error: "invalid_invitation" }, 400);
  }
  try {
    const repository = getB2BRepository();
    const access = await authorizeOrganizationAction(session, input.organizationId, "manage_members", repository);
    if (!access.allowed) return json({ error: access.reason === "unauthenticated" ? "unauthenticated" : "forbidden" }, access.reason === "unauthenticated" ? 401 : 403);
    const revoked = await repository.revokeOrganizationInvitation(
      access.organizationId, input.invitationId, access.userId, access.role as "owner" | "admin"
    );
    return revoked ? json({ data: { revoked: true } }) : json({ error: "invitation_not_active" }, 409);
  } catch (error) {
    if (error instanceof Error && error.message === "INVITATION_PERMISSION_CHANGED") return json({ error: "forbidden" }, 403);
    return json({ error: "service_unavailable" }, 503);
  }
}
