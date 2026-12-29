import { cache, fetch } from "sdk";
import { parseMarketPrices, readBoundedJson } from "../lib/ton-account.js";

const PRICE_CACHE_KEY = "bankster:ton-market-prices";
const PRICE_TTL_SECONDS = 300;

/**
 * Refresh public market quotes out of the Mini App request path.
 * This task is safe to run more than once; it only replaces a short-lived cache.
 */
export default async function () {
  const response = await fetch(
    "https://api.coingecko.com/api/v3/simple/price?ids=the-open-network,tether&vs_currencies=usd",
    {
      headers: { accept: "application/json" },
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(5_000) } : {})
    }
  );
  if (!response.ok) throw new Error("MARKET_PRICE_PROVIDER_UNAVAILABLE");
  const prices = parseMarketPrices(await readBoundedJson(response, 64 * 1024));
  if (prices.ton === null && prices.usdt === null) {
    throw new Error("MARKET_PRICE_RESPONSE_INVALID");
  }
  await cache.set(PRICE_CACHE_KEY, prices, { ttl: PRICE_TTL_SECONDS });
}
