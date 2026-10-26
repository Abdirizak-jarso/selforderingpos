import { NextResponse } from "next/server";
import { getStaff, canAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { focusOrder, tableState } from "@/lib/orders";

export const dynamic = "force-dynamic";

export async function GET() {
  const staff = await getStaff();
  if (!staff || !canAccess(staff, "WAITER")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const tables = await prisma.table.findMany({
    relationLoadStrategy: "join", // one round trip instead of one per relation
    where: { branchId: staff.branchId },
    orderBy: { number: "asc" },
    include: {
      claimedBy: { select: { name: true } },
      orders: { where: { closedAt: null }, orderBy: { createdAt: "asc" }, include: { items: true } },
    },
  });

  return NextResponse.json(
    {
      tables: tables.map((t) => {
        const order = focusOrder(t.orders);
        const shape = (o: (typeof t.orders)[number]) => ({
          id: o.id,
          status: o.status,
          total: o.total,
          createdAt: o.createdAt,
          updatedAt: o.updatedAt,
          paymentClaimed: !!o.paymentClaimedAt,
          mpesaName: o.mpesaName,
          placedBy: o.placedByName,
          items: o.items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, selectedOptions: i.selectedOptions, notes: i.notes })),
        });
        return {
          id: t.id,
          number: t.number,
          state: tableState(t.status, order?.status),
          claimedBy: t.claimedBy?.name ?? null,
          claimedAt: t.claimedAt,
          // `order` is the one the card's buttons act on; `orders` is everything open at the table, oldest first.
          order: order && shape(order),
          orders: t.orders.map(shape),
        };
      }),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
