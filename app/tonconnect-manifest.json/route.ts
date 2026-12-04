import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  // Render provides the canonical public URL at runtime. Prefer it because
  // request headers can expose the internal localhost port behind its proxy.
  const renderUrl = process.env.RENDER_EXTERNAL_URL?.replace(/\/+$/, "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? "https";
  const forwardedOrigin = host ? `${protocol}://${host}` : request.nextUrl.origin;
  const origin = renderUrl || forwardedOrigin;

  return NextResponse.json({
    url: origin,
    name: "THE BANKSTER",
    iconUrl: new URL("/bankster-icon.svg", origin).toString()
  }, {
    headers: { "Cache-Control": "public, max-age=300" }
  });
}
