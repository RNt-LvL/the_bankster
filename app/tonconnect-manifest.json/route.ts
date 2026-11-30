import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  return NextResponse.json({
    url: origin,
    name: "THE BANKSTER",
    iconUrl: new URL("/bankster-icon.svg", origin).toString()
  }, {
    headers: { "Cache-Control": "public, max-age=300" }
  });
}
