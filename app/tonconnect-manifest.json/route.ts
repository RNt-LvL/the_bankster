import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  // Render terminates TLS at its proxy, so nextUrl.origin may expose
  // the internal localhost port. Use the public forwarded host/protocol.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const protocol = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ?? "https";
  const origin = host ? `${protocol}://${host}` : request.nextUrl.origin;

  return NextResponse.json({
    url: origin,
    name: "THE BANKSTER",
    iconUrl: new URL("/bankster-icon.svg", origin).toString()
  }, {
    headers: { "Cache-Control": "public, max-age=300" }
  });
}
