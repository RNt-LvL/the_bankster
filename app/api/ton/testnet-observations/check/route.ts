import { NextRequest, NextResponse } from "next/server";
import { consumeTonAccountRequest } from "../../../../../lib/ton-inbound-rate-limit.ts";
import { readBoundedJson } from "../../../../../lib/read-bounded-json.ts";
import { getB2BRepository } from "../../../../../lib/b2b-db.ts";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../../lib/telegram-session.ts";
import { isSameOriginRequest } from "../../../../../lib/request-origin.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TESTNET_TONCENTER = "https://testnet.toncenter.com/api/v2/getTransactions";

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" } }
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Re-check one saved testnet observation against TON Center. A positive match
 * is append-only provider evidence, not a consensus proof or deposit credit.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return errorResponse("Invalid request origin.", 403);
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return errorResponse("A JSON request body is required.", 415);
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, 16_384);
  } catch {
    return errorResponse("Invalid or oversized request body.", 400);
  }
  if (!isRecord(body)) return errorResponse("Invalid request body.", 400);

  const organizationId = typeof body.organizationId === "string" ? body.organizationId.trim() : "";
  const transactionHash = typeof body.transactionHash === "string" ? body.transactionHash.trim() : "";
  if (!organizationId || organizationId.length > 128 ||
      !/^[A-Za-z0-9_+/=-]{16,128}$/.test(transactionHash)) {
    return errorResponse("A valid organization and transaction hash are required.", 400);
  }

  const admission = consumeTonAccountRequest("ton-testnet-reconcile");
  if (!admission.allowed) {
    return NextResponse.json(
      { error: "Too many testnet checks. Please retry shortly." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "Retry-After": String(admission.retryAfterSeconds)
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
    const organization = organizations.find((entry) => entry.organizationId === organizationId);
    if (!organization || !["owner", "admin", "accountant"].includes(organization.role)) {
      return errorResponse("Organization access denied.", 403);
    }

    const target = await repository.getTonTestnetObservationTarget(organizationId, transactionHash);
    if (!target) return errorResponse("Saved testnet observation was not found.", 404);

    const url = new URL(TESTNET_TONCENTER);
    url.searchParams.set("address", target.address);
    url.searchParams.set("lt", target.logicalTime);
    url.searchParams.set("hash", transactionHash);
    url.searchParams.set("limit", "1");

    let payload: unknown;
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error("TON_TESTNET_PROVIDER_UNAVAILABLE");
      payload = await readBoundedJson(response, 2_097_152);
    } catch {
      await repository.recordTonTestnetObservationCheck(
        organizationId, transactionHash, "provider_unavailable"
      );
      return errorResponse("TON testnet provider is unavailable; the observation remains unverified.", 503);
    }

    if (!isRecord(payload) || payload.ok !== true || !Array.isArray(payload.result)) {
      await repository.recordTonTestnetObservationCheck(
        organizationId, transactionHash, "provider_unavailable"
      );
      return errorResponse("TON testnet provider returned an invalid response; the observation remains unverified.", 502);
    }

    const found = payload.result.some((item) => {
      if (!isRecord(item) || !isRecord(item.transaction_id)) return false;
      const hash = item.transaction_id.hash;
      const lt = item.transaction_id.lt;
      return typeof hash === "string" && hash.toLowerCase() === transactionHash.toLowerCase() &&
        (typeof lt === "string" || typeof lt === "number") && String(lt) === target.logicalTime;
    });

    if (!found) {
      return NextResponse.json(
        {
          network: "ton-testnet",
          transactionHash,
          checkResult: "inconclusive",
          finalityStatus: "unverified",
          observationOnly: true,
          ledgerCredited: false,
          message: "The provider did not return this transaction in the targeted lookup. This is not proof of a reorg or non-inclusion."
        },
        { headers: { "Cache-Control": "no-store, max-age=0", Vary: "Cookie" } }
      );
    }

    await repository.recordTonTestnetObservationCheck(organizationId, transactionHash, "provider_seen");
    return NextResponse.json(
      {
        network: "ton-testnet",
        transactionHash,
        checkResult: "provider_seen",
        finalityStatus: "unverified",
        observationOnly: true,
        ledgerCredited: false
      },
      { headers: { "Cache-Control": "no-store, max-age=0", Vary: "Cookie" } }
    );
  } catch {
    return errorResponse("Unable to reconcile this testnet observation right now.", 503);
  }
}
