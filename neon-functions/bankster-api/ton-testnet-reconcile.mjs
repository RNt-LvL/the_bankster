export async function lookupTestnetObservation({
  target,
  transactionHash,
  fetchImpl,
  readJson,
  matches
}) {
  if (!target || typeof target.address !== "string" ||
      typeof target.logicalTime !== "string" || typeof transactionHash !== "string" ||
      typeof fetchImpl !== "function" || typeof readJson !== "function" || typeof matches !== "function") {
    return null;
  }

  const url = new URL("https://testnet.toncenter.com/api/v2/getTransactions");
  url.searchParams.set("address", target.address);
  url.searchParams.set("lt", target.logicalTime);
  url.searchParams.set("hash", transactionHash);
  url.searchParams.set("limit", "1");
  url.searchParams.set("archival", "true");

  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return null;
    const payload = await readJson(response, 2_097_152);
    return matches(payload, target.logicalTime, transactionHash);
  } catch {
    return null;
  }
}
