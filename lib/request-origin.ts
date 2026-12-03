/**
 * Compare Origin against the externally visible host behind Render's trusted proxy.
 * NextRequest.url can contain an internal/proxy scheme, so comparing against it
 * directly incorrectly rejects legitimate HTTPS Mini App POSTs.
 */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host");
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProto || "https";

  if (!host || (protocol !== "https" && protocol !== "http")) return false;

  try {
    const parsedOrigin = new URL(origin);
    const expectedOrigin = new URL(`${protocol}://${host}`);
    if (parsedOrigin.origin !== expectedOrigin.origin) return false;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
}
