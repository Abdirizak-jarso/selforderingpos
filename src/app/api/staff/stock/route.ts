import { NextResponse } from "next/server";
import { getStaff, canAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Counts for every counted item of the branch, for the waiter's stock strip. Empty when the restaurant doesn't count anything. */
export async function GET() {
  const staff = await getStaff();
  if (!staff || !canAccess(staff, "WAITER")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const levels = await prisma.stockLevel.findMany({
    where: { menuItem: { trackStock: true, category: { restaurant: { branches: { some: { id: staff.branchId } } } } } },
    orderBy: [{ menuItem: { category: { sortOrder: "asc" } } }, { menuItem: { sortOrder: "asc" } }, { variant: "asc" }],
    select: { id: true, variant: true, qty: true, lowAt: true, menuItem: { select: { name: true } } },
  });
  return NextResponse.json(
    { levels: levels.map((l) => ({ id: l.id, name: l.menuItem.name, variant: l.variant, qty: l.qty, lowAt: l.lowAt })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
