import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Is the site up, which version is live, and can it reach its database? Safe to call from anywhere:
 * it returns only "ok"/"down" and the commit id, never connection details or error messages.
 */
export async function GET() {
  const version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local";
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok", database: "ok", version }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("health check: database unreachable", e instanceof Error ? e.message : e);
    return NextResponse.json({ status: "error", database: "down", version }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
