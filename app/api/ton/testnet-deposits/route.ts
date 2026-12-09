import { NextRequest, NextResponse } from "next/server";
import { normalizeTonAddress } from "../../../../../lib/ton-address.ts";
import { parseTestnetIncomingTransfers } from "../../../../../lib/ton-testnet-deposits.ts";
import { consumeTonAccountRequest } from "../../../../../lib/ton-inbound-rate-limit.ts";
import { readBoundedJson } from "../../../../../lib/read-bounded-json.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const TESTNET_TONCENTER = "https://testnet.toncenter.com/api/v2/getTransactions";

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store, max-age=0" } }
  );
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
    const url = new URL(TESTNET_TONCENTER);
    url.searchParams.set("address", address);
    url.searchParams.set("limit", "20");
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return errorResponse("TON testnet provider is temporarily unavailable.", 503);

    const payload = await readBoundedJson(response, 1_048_576);
    const transfers = parseTestnetIncomingTransfers(payload, address);
    if (transfers === null) return errorResponse("TON testnet provider returned an invalid response.", 502);

    return NextResponse.json(
      {
        network: "ton-testnet",
        address,
        observationOnly: true,
        ledgerCredited: false,
        transfers
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch {
    return errorResponse("Unable to query TON testnet right now.", 503);
  }
}
