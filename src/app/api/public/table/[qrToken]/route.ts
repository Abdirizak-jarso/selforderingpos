import { NextResponse } from "next/server";
import { getPublicState } from "@/lib/public";
import { readDeviceToken } from "@/lib/seating";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { qrToken: string } }) {
  const state = await getPublicState(params.qrToken, readDeviceToken(params.qrToken));
  if (!state) return NextResponse.json({ error: "Unknown table" }, { status: 404 });
  return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
