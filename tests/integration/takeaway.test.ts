import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { line } from "../helpers/flow";
import { clearSession } from "../helpers/session";
import { advanceOrder, cancelOrder, confirmPayment, placeTakeawayOrder, markTakeawayPaid, placeWaiterOrder, printAndRelease, printWalkInReceipt } from "@/app/staff/actions";
import { joinTable, placeOrder } from "@/app/order/[qrToken]/actions";
import { getTableWithMenu } from "@/lib/public";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
  await signInAs(w.staff.waiter.id);
});

const ticket = async (cart = [line(w.menu.espresso.id, 2)], opts: Parameters<typeof placeTakeawayOrder>[1] = {}) => {
  const res = await placeTakeawayOrder(cart, opts);
  if (!res.ok) throw new Error(res.error);
  return res.orderId!;
};

describe("takeaway tickets (walk-ins at the counter, like a till)", () => {
  it("creates a ticket on the built-in counter without seating or claiming anything", async () => {
    const id = await ticket(undefined, { customerName: "  Hodan   A ", requestId: "r1" });
    const order = await db.order.findUniqueOrThrow({ where: { id }, include: { table: true } });
    expect(order).toMatchObject({ status: "PLACED", total: 500, placedByName: "Amina", customerName: "Hodan A", paidAt: null });
    expect(order.table).toMatchObject({ number: 0, isCounter: true, status: "AVAILABLE", seatingId: null });
    // the real tables are untouched
    expect(await db.table.count({ where: { isCounter: false, status: "CLAIMED" } })).toBe(0);
  });

  it("uses one counter, however many tickets", async () => {
    await ticket();
    await ticket();
    expect(await db.table.count({ where: { isCounter: true } })).toBe(1);
    expect(await db.order.count()).toBe(2);
  });

  it("a retried tap with the same request id returns the same ticket", async () => {
    const a = await ticket(undefined, { requestId: "same" });
    const b = await ticket(undefined, { requestId: "same" });
    expect(b).toBe(a);
    expect(await db.order.count()).toBe(1);
  });

  it("the receipt is the next step: unpaid, printing waits for 'payment received', which closes only that ticket", async () => {
    const a = await ticket();
    const b = await ticket([line(w.menu.espresso.id, 1)]);
    expect(await printWalkInReceipt(a)).toMatchObject({ ok: true, finished: false });
    expect(await db.order.findUniqueOrThrow({ where: { id: a } })).toMatchObject({ status: "AWAITING_PAYMENT", closedAt: null, paidAt: null });
    expect(await printWalkInReceipt(a)).toMatchObject({ ok: true, finished: false }); // printing again changes nothing
    expect((await db.order.findUniqueOrThrow({ where: { id: a } })).status).toBe("AWAITING_PAYMENT");
    expect((await confirmPayment(a)).ok).toBe(true);
    const done = await db.order.findUniqueOrThrow({ where: { id: a } });
    expect(done.status).toBe("PAID");
    expect(done.paidAt).not.toBeNull();
    expect(done.closedAt).not.toBeNull();
    expect(await db.order.findUniqueOrThrow({ where: { id: b } })).toMatchObject({ status: "PLACED", closedAt: null, paidAt: null }); // the other customer is untouched
  });

  it("paid at the counter: printing the receipt finishes the ticket straight away", async () => {
    const id = await ticket(undefined, { paid: true });
    expect((await db.order.findUniqueOrThrow({ where: { id } })).paidAt).not.toBeNull();
    expect(await printWalkInReceipt(id)).toMatchObject({ ok: true, finished: true });
    const o = await db.order.findUniqueOrThrow({ where: { id } });
    expect(o.status).toBe("PAID");
    expect(o.closedAt).not.toBeNull();
    expect((await printWalkInReceipt(id)).ok).toBe(false); // already closed
  });

  it("marking it paid first, then printing, also finishes it; the walk-in receipt is for walk-ins only", async () => {
    const id = await ticket();
    expect((await markTakeawayPaid(id)).ok).toBe(true);
    expect(await printWalkInReceipt(id)).toMatchObject({ ok: true, finished: true });
    await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)]);
    const tableOrder = await db.order.findFirstOrThrow({ where: { table: { number: 1 } } });
    expect((await printWalkInReceipt(tableOrder.id)).ok).toBe(false); // a table order has its own receipt step
    expect((await printWalkInReceipt("nope")).ok).toBe(false);
    clearSession();
    expect((await printWalkInReceipt(id)).ok).toBe(false);
  });

  it("marking a ticket paid works once, only for walk-in tickets, and not after the receipt was printed unpaid", async () => {
    const a = await ticket();
    expect((await markTakeawayPaid(a)).ok).toBe(true);
    expect((await markTakeawayPaid(a)).ok).toBe(false); // already paid
    await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)]);
    const tableOrder = await db.order.findFirstOrThrow({ where: { table: { number: 1 } } });
    expect((await markTakeawayPaid(tableOrder.id)).ok).toBe(false); // table orders use confirm-payment
    const b = await ticket();
    await printWalkInReceipt(b);
    expect((await markTakeawayPaid(b)).ok).toBe(false); // receipt printed: take payment instead
  });

  it("settling a table does not touch open takeaway tickets, and cancelling a ticket is its own thing", async () => {
    const t = await ticket();
    expect((await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)])).ok).toBe(true);
    const tableOrder = await db.order.findFirstOrThrow({ where: { table: { number: 1 } } });
    for (const from of ["PLACED", "PREPARING", "READY"] as const) await advanceOrder(tableOrder.id, from);
    expect((await printAndRelease(tableOrder.id)).ok).toBe(true); // pays and clears table 1
    expect(await db.order.findUniqueOrThrow({ where: { id: t } })).toMatchObject({ status: "PLACED", closedAt: null });
    expect((await cancelOrder(t)).ok).toBe(true);
    const cancelled = await db.order.findUniqueOrThrow({ where: { id: t } });
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.closedAt).not.toBeNull();
  });

  it("takes counted items off the stock, refuses when short, and gives them back when cancelled before it is served", async () => {
    const cat = await db.menuCategory.findFirstOrThrow();
    const croissant = await db.menuItem.create({ data: { categoryId: cat.id, name: "Croissant", price: 350, trackStock: true } });
    await db.stockLevel.create({ data: { menuItemId: croissant.id, variant: "", qty: 3 } });
    const id = await ticket([line(croissant.id, 2)]);
    expect((await db.stockLevel.findFirstOrThrow({ where: { menuItemId: croissant.id } })).qty).toBe(1);
    expect(await placeTakeawayOrder([line(croissant.id, 2)])).toEqual({ ok: false, error: "Only 1 Croissant left.", stock: true });
    expect((await placeTakeawayOrder([line(croissant.id, 2)], { sellAnyway: true })).ok).toBe(true);
    expect((await cancelOrder(id)).ok).toBe(true);
    expect((await db.stockLevel.findFirstOrThrow({ where: { menuItemId: croissant.id } })).qty).toBe(-1 + 2); // -1 after selling past zero, +2 returned
  });

  it("rejects bad carts and signed-out use, and caps open tickets", async () => {
    expect((await placeTakeawayOrder([])).ok).toBe(false);
    expect((await placeTakeawayOrder([line(w.menu.soldOut.id)])).ok).toBe(false);
    expect((await placeTakeawayOrder([line(w.menu.espresso.id, 21)])).ok).toBe(false);
    expect(await db.order.count()).toBe(0);
    clearSession();
    expect((await placeTakeawayOrder([line(w.menu.espresso.id)])).ok).toBe(false);
    await signInAs(w.staff.admin.id);
    expect((await placeTakeawayOrder([line(w.menu.espresso.id)])).ok).toBe(true); // an admin can too
    for (let i = 0; i < 59; i++) await ticket();
    expect((await placeTakeawayOrder([line(w.menu.espresso.id)])).ok).toBe(false); // 60 open already
  });

  it("guests can never reach the counter through its code", async () => {
    await ticket();
    const counter = await db.table.findFirstOrThrow({ where: { isCounter: true } });
    expect((await joinTable(counter.qrToken)).ok).toBe(false);
    expect(await placeOrder(counter.qrToken, [line(w.menu.espresso.id)])).toEqual({ ok: false, error: "Unknown table" });
    expect(await getTableWithMenu(counter.qrToken)).toBeNull();
  });
});
