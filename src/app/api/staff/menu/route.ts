import { NextResponse } from "next/server";
import { getStaff, canAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/** The branch's menu for the waiter's "New order" screen: available items only, in the order printed on the menu. */
export async function GET() {
  const staff = await getStaff();
  if (!staff || !canAccess(staff, "WAITER")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const categories = await prisma.menuCategory.findMany({
    relationLoadStrategy: "join",
    where: { restaurant: { branches: { some: { id: staff.branchId } } }, items: { some: { available: true } } },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true,
      name: true,
      items: {
        where: { available: true },
        orderBy: { sortOrder: "asc" },
        select: { id: true, name: true, price: true, options: { orderBy: { sortOrder: "asc" }, select: { name: true, choices: true } } },
      },
    },
  });
  return NextResponse.json({ categories }, { headers: { "Cache-Control": "no-store" } });
}
