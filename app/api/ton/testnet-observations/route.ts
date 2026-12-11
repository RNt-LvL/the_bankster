import { NextRequest, NextResponse } from "next/server";
import { getB2BRepository } from "../../../../lib/b2b-db.ts";
import { normalizeTonAddress } from "../../../../lib/ton-address.ts";
import { consumeTonAccountRequest } from "../../../../lib/ton-inbound-rate-limit.ts";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache",
        Vary: "Cookie"
      }
    }
  );
}

/** Authenticated tenant-scoped read of stored testnet chain observations. */
export async function GET(request: NextRequest) {
  const organizationId = request.nextUrl.searchParams.get("organizationId")?.trim() ?? "";
  const rawAddress = request.nextUrl.searchParams.get("address")?.trim();
  const address: string | undefined = rawAddress ? normalizeTonAddress(rawAddress) ?? undefined : undefined;
  const rawLimit = request.nextUrl.searchParams.get("limit");
  const limit = rawLimit === null ? 100 : Number(rawLimit);

  if (!organizationId || organizationId.length > 128 || (rawAddress && !address) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return errorResponse("Invalid organization, address, or limit.", 400);
  }

  const admission = consumeTonAccountRequest("ton-testnet-history");
  if (!admission.allowed) {
    return NextResponse.json(
      { error: "Too many testnet history requests. Please retry shortly." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "Retry-After": String(admission.retryAfterSeconds),
          Vary: "Cookie"
        }
      }
    );
  }

  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    return errorResponse("Testnet observation storage is not configured.", 503);
  }
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = token ? verifyTelegramSessionToken(token, secret) : null;
  if (!session) return errorResponse("Authentication required.", 401);

  try {
    const repository = getB2BRepository();
    if (!await repository.isAuthSessionActive(session.sessionId, session.telegramUserId)) {
      return errorResponse("Authentication required.", 401);
    }
    const organizations = await repository.listUserOrganizations(session.telegramUserId);
    if (!organizations.some((organization) => organization.organizationId === organizationId)) {
      return errorResponse("Organization access denied.", 403);
    }
    const observations = await repository.listTonTestnetObservations(organizationId, address, limit);
    return NextResponse.json(
      {
        network: "ton-testnet",
        observationOnly: true,
        ledgerCredited: false,
        finalityStatus: "unverified",
        observations
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
          Pragma: "no-cache",
          Vary: "Cookie"
        }
      }
    );
  } catch {
    return errorResponse("Unable to read TON testnet observations right now.", 503);
  }
}
