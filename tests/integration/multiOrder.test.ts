import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { line, seat, advanceTo, statusOf } from "../helpers/flow";
import { placeOrder } from "@/app/order/[qrToken]/actions";
import { confirmPayment, printAndRelease, clearTable, cancelOrder } from "@/app/staff/actions";
import { getPublicState } from "@/lib/public";
import { readDeviceToken } from "@/lib/seating";
import { focusOrder } from "@/lib/orders";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

const qr = () => w.tables[0].qrToken;
async function round(id: string, menuItem = w.menu.espresso, qty = 1) {
  const r = await placeOrder(qr(), [line(menuItem.id, qty)], id);
  if (!r.ok) throw new Error(r.error);
  return r.orderId;
}

describe("several orders at one table", () => {
  it("a guest can order several rounds; the phone sees all of them, newest first, with the newest as `order`", async () => {
    await seat(w);
    const first = await round("r1");
    const second = await round("r2", w.menu.milkTea, 2);
    const s = await getPublicState(qr(), readDeviceToken(qr()));
    expect(s?.orders.map((o) => o.id)).toEqual([second, first]);
    expect(s?.order?.id).toBe(second);
    expect(s?.orders[1].total).toBe(250);
  });

  it("Print receipt settles every served order of the table at once and releases it", async () => {
    await seat(w);
    const a = await round("r1");
    const b = await round("r2");
    await advanceTo(w, a, "SERVED");
    await advanceTo(w, b, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await printAndRelease(a)).ok).toBe(true);
    const rows = await db.order.findMany();
    expect(rows.map((o) => o.status)).toEqual(["PAID", "PAID"]);
    expect(rows.every((o) => o.paidAt && o.closedAt)).toBe(true);
    expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status).toBe("AVAILABLE");
  });

  it("Print receipt is refused while another order at the table is still being made; nothing changes", async () => {
    await seat(w);
    const a = await round("r1");
    const b = await round("r2");
    await advanceTo(w, a, "SERVED");
    await signInAs(w.staff.waiter.id);
    const r = await printAndRelease(a);
    expect(r.ok).toBe(false);
    expect(await statusOf(a)).toBe("SERVED");
    expect(await statusOf(b)).toBe("PLACED");
    expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status).toBe("CLAIMED");
  });

  it("an order cancelled by the waiter is left out; the others still print and settle", async () => {
    await seat(w);
    const a = await round("r1");
    const b = await round("r2");
    await signInAs(w.staff.waiter.id);
    expect((await cancelOrder(b)).ok).toBe(true);
    await advanceTo(w, a, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await printAndRelease(a)).ok).toBe(true);
    expect(await statusOf(a)).toBe("PAID");
    expect(await statusOf(b)).toBe("CANCELLED");
  });

  it("Confirm payment marks all served orders of the table paid; the table cannot be cleared before that", async () => {
    await seat(w);
    const a = await round("r1");
    const b = await round("r2");
    await advanceTo(w, a, "SERVED");
    await advanceTo(w, b, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await clearTable(w.tables[0].id)).ok).toBe(false);
    expect((await confirmPayment(a)).ok).toBe(true);
    expect([await statusOf(a), await statusOf(b)]).toEqual(["PAID", "PAID"]);
    expect((await clearTable(w.tables[0].id)).ok).toBe(true);
  });

  it("only the waiter's own branch can settle: an unauthenticated caller changes nothing", async () => {
    await seat(w);
    const a = await round("r1");
    await advanceTo(w, a, "SERVED");
    await signInAs(null);
    expect((await printAndRelease(a)).ok).toBe(false);
    expect((await confirmPayment(a)).ok).toBe(false);
    expect(await statusOf(a)).toBe("SERVED");
  });
});

describe("focusOrder (which order the waiter card works on)", () => {
  const o = (id: string, status: "PLACED" | "PREPARING" | "READY" | "SERVED" | "PAID") => ({ id, status });
  it("picks the oldest order that still needs handling, otherwise the latest", () => {
    expect(focusOrder([o("a", "SERVED"), o("b", "PLACED"), o("c", "READY")])?.id).toBe("b");
    expect(focusOrder([o("a", "SERVED"), o("b", "SERVED")])?.id).toBe("b");
    expect(focusOrder([])).toBeUndefined();
  });
});
