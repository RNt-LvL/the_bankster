/**
 * Compare Origin against the externally visible host behind Render's proxy.
 * NextRequest.url may use an internal scheme, which is not the browser origin.
 */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host") || new URL(request.url).host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol = forwardedProto || (request.headers.get("host") || forwardedHost ? "https" : new URL(request.url).protocol.replace(":", ""));

  if (!host || (protocol !== "https" && protocol !== "http")) return false;
  try {
    if (new URL(origin).origin !== new URL(`${protocol}://${host}`).origin) return false;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
}
