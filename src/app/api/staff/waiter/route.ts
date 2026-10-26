import { NextResponse } from "next/server";
import { getStaff, canAccess } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { focusOrder, tableState } from "@/lib/orders";

export const dynamic = "force-dynamic";

/** The open tickets at the takeaway counter, oldest first. */
const loadTakeaway = (branchId: string) =>
  prisma.order.findMany({ where: { closedAt: null, table: { branchId, isCounter: true } }, orderBy: { createdAt: "asc" }, include: { items: true } });

export async function GET() {
  const staff = await getStaff();
  if (!staff || !canAccess(staff, "WAITER")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const takeawayP = loadTakeaway(staff.branchId); // asked at the same time as the tables, so it adds no waiting
  const tables = await prisma.table.findMany({
    relationLoadStrategy: "join", // one round trip instead of one per relation
    where: { branchId: staff.branchId, isCounter: false },
    orderBy: { number: "asc" },
    include: {
      claimedBy: { select: { name: true } },
      orders: { where: { closedAt: null }, orderBy: { createdAt: "asc" }, include: { items: true } },
    },
  });

  type OrderRow = Awaited<ReturnType<typeof loadTakeaway>>[number];
  const shape = (o: OrderRow) => ({
    id: o.id,
    status: o.status,
    total: o.total,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    paymentClaimed: !!o.paymentClaimedAt,
    paid: !!o.paidAt,
    mpesaName: o.mpesaName,
    placedBy: o.placedByName,
    customerName: o.customerName,
    items: o.items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, selectedOptions: i.selectedOptions, notes: i.notes })),
  });
  const takeaway = await takeawayP;

  return NextResponse.json(
    {
      // Open takeaway tickets (the counter), oldest first: each is its own customer.
      takeaway: takeaway.map(shape),
      tables: tables.map((t) => {
        const order = focusOrder(t.orders);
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
