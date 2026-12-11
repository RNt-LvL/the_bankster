import { NextRequest, NextResponse } from "next/server";
import { normalizeTonAddress } from "../../../../lib/ton-address.ts";
import { getTestnetTransactionPageCursor, parseTestnetIncomingTransfers } from "../../../../lib/ton-testnet-deposits.ts";
import { consumeTonAccountRequest } from "../../../../lib/ton-inbound-rate-limit.ts";
import { readBoundedJson } from "../../../../lib/read-bounded-json.ts";
import { getB2BRepository } from "../../../../lib/b2b-db.ts";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session.ts";
import { isSameOriginRequest } from "../../../../lib/request-origin.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TESTNET_TONCENTER = "https://testnet.toncenter.com/api/v2/getTransactions";
const MAX_REQUEST_BYTES = 16_384;

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" } }
  );
}

async function fetchIncomingTransfers(
  address: string,
  cursor: { lt: string; hash: string } | null = null
) {
  const url = new URL(TESTNET_TONCENTER);
  url.searchParams.set("address", address);
  url.searchParams.set("limit", "100");
  if (cursor) {
    url.searchParams.set("lt", cursor.lt);
    url.searchParams.set("hash", cursor.hash);
  }
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return null;
  const payload = await readBoundedJson(response, 2_097_152);
  const page = getTestnetTransactionPageCursor(payload);
  const transfers = parseTestnetIncomingTransfers(payload, address);
  if (!page || transfers === null) return null;
  // TON Center returns newest-first. Advance only from a full page; a short
  // page means this address has reached the currently available history edge.
  const nextCursor = page.transactionCount === 100 ? page.cursor : null;
  if (page.transactionCount === 100 && !nextCursor) return null;
  return { transfers, transactionCount: page.transactionCount, nextCursor };
}

/**
 * Public-chain testnet observation only. It never writes to the customer
 * ledger, changes balances, or treats an observed transaction as a deposit.
 */
export async function GET(request: NextRequest) {
  const input = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  const address = normalizeTonAddress(input);
  if (!address) return errorResponse("A valid TON testnet wallet address is required.", 400);

  const admission = consumeTonAccountRequest("ton-testnet-observer");
  if (!admission.allowed) {
    return NextResponse.json(
      { error: "Too many testnet lookups. Please retry shortly." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "Retry-After": String(admission.retryAfterSeconds)
        }
      }
    );
  }

  try {
    const page = await fetchIncomingTransfers(address);
    if (page === null) return errorResponse("TON testnet provider returned an invalid response.", 502);
    return NextResponse.json(
      { network: "ton-testnet", address, observationOnly: true, ledgerCredited: false, transfers: page.transfers },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch {
    return errorResponse("Unable to query TON testnet right now.", 503);
  }
}

/**
 * Authenticated, tenant-scoped persistence of public testnet observations.
 * This records immutable chain facts only; it never creates or credits balances.
 */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return errorResponse("Invalid request origin.", 403);
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return errorResponse("A JSON request body is required.", 415);
  }

  let body: unknown;
  try {
    body = await readBoundedJson(request, MAX_REQUEST_BYTES);
  } catch {
    return errorResponse("Invalid or oversized request body.", 400);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse("Invalid request body.", 400);
  }

  const input = body as Record<string, unknown>;
  const organizationId = typeof input.organizationId === "string" ? input.organizationId.trim() : "";
  const address = normalizeTonAddress(input.address);
  if (!organizationId || organizationId.length > 128 || !address) {
    return errorResponse("A valid organization and TON testnet address are required.", 400);
  }

  const admission = consumeTonAccountRequest("ton-testnet-persist");
  if (!admission.allowed) {
    return NextResponse.json(
      { error: "Too many testnet sync requests. Please retry shortly." },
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

    const syncState = await repository.getTonTestnetObservationCursor(organizationId, address);
    const cursor = syncState.backfillComplete || !syncState.lt || !syncState.hash
      ? null
      : { lt: syncState.lt, hash: syncState.hash };
    const page = await fetchIncomingTransfers(address, cursor);
    if (page === null) return errorResponse("TON testnet provider returned an invalid response.", 502);
    const backfillComplete = syncState.backfillComplete || page.transactionCount < 100;
    const nextCursor = backfillComplete ? null : page.nextCursor;
    const inserted = await repository.recordTonTestnetObservationPage(
      organizationId, address, page.transfers, nextCursor, backfillComplete
    );
    return NextResponse.json(
      {
        network: "ton-testnet",
        address,
        observed: page.transfers.length,
        pageTransactions: page.transactionCount,
        newlyStored: inserted,
        nextCursor,
        historyPageComplete: backfillComplete,
        observationOnly: true,
        ledgerCredited: false,
        finalityStatus: "unverified"
      },
      { headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } }
    );
  } catch {
    return errorResponse("Unable to persist TON testnet observations right now.", 503);
  }
}
