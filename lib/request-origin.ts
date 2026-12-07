/**
 * Compare Origin against the request Host.
 *
 * Render terminates public TLS at its edge and forwards HTTP to the service.
 * Do not use X-Forwarded-Host here: it is not needed for this check and may
 * contain client-supplied values unless the proxy explicitly sanitizes it.
 */
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  // Host is the authority for the incoming request. On Render, HTTPS is
  // terminated at the edge; X-Forwarded-Proto communicates the public scheme.
  // Never let X-Forwarded-Host override Host for a security decision.
  const host = request.headers.get("host") || new URL(request.url).host;
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const protocol =
    forwardedProto ||
    (request.headers.get("host")
      ? "https"
      : new URL(request.url).protocol.replace(":", ""));

  if (!host || (protocol !== "https" && protocol !== "http")) return false;
  try {
    if (new URL(origin).origin !== new URL(`${protocol}://${host}`).origin) return false;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
}
