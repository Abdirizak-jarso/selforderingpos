import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { line, payAndClear, advanceTo } from "../helpers/flow";
import { newPhone, type Phone } from "../helpers/phones";
import { joinTable, placeOrder, claimPayment, submitReview } from "@/app/order/[qrToken]/actions";
import { cancelOrder, claimTable, clearTable, printAndRelease } from "@/app/staff/actions";
import { getPublicState } from "@/lib/public";
import { readDeviceToken, MAX_PHONES_PER_SEATING } from "@/lib/seating";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

const qr = (i = 0) => w.tables[i].qrToken;
const cart = () => [line(w.menu.espresso.id, 2)];
const stateFor = (p: Phone, i = 0) => p.as(async () => getPublicState(qr(i), readDeviceToken(qr(i))));
const joinAs = (p: Phone) => p.as(() => joinTable(qr()));
const orderAs = (p: Phone, requestId?: string, i = 0) => p.as(() => placeOrder(qr(i), cart(), requestId));
const ok = (r: { ok: boolean } & Record<string, unknown>) => {
  if (!r.ok) throw new Error(String(r.error));
  return r as { ok: true; orderId: string };
};

/** Party A orders, pays and is released by the waiter. Party B (a new phone) then orders. */
async function partyAGoneBOrdered() {
  const a = newPhone("A");
  const orderA = ok(await orderAs(a, "a1"));
  await advanceTo(w, orderA.orderId, "SERVED");
  await signInAs(w.staff.waiter.id);
  expect((await printAndRelease(orderA.orderId)).ok).toBe(true);
  const b = newPhone("B");
  const orderB = ok(await orderAs(b, "b1"));
  return { a, b, orderA: orderA.orderId, orderB: orderB.orderId };
}

describe("scan, see the menu, order: no waiter step", () => {
  it("the first order at a free table seats it, gives the phone its own secret cookie, and the phone sees its order", async () => {
    const p = newPhone("p");
    expect((await stateFor(p))?.access).toBe("none"); // looking at the menu: nothing is created yet
    expect(await db.seatDevice.count()).toBe(0);
    const placed = ok(await orderAs(p, "r1"));
    const t = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(t.status).toBe("CLAIMED");
    expect(await db.seatDevice.count({ where: { seatingId: t.seatingId!, approved: true } })).toBe(1);
    const seen = await stateFor(p);
    expect(seen?.access).toBe("approved");
    expect(seen?.order?.id).toBe(placed.orderId);
  });

  it("looking at a table (the page, or a poll) never changes it", async () => {
    await stateFor(newPhone("p"));
    await joinAs(newPhone("q"));
    const t = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(t.status).toBe("AVAILABLE");
    expect(await db.order.count()).toBe(0);
  });

  it("two phones ordering at the same instant on a free table share ONE seating", async () => {
    const [r1, r2] = await Promise.all([orderAs(newPhone("p1"), "r1"), orderAs(newPhone("p2"), "r2")]);
    expect([r1.ok, r2.ok]).toEqual([true, true]);
    const seatings = new Set((await db.order.findMany()).map((o) => o.seatingId));
    expect(seatings.size).toBe(1);
    expect(await db.seatDevice.count()).toBe(2);
  });

  it("every phone that scans a table in use joins at once, sees the table's orders, and can order too", async () => {
    const first = newPhone("first");
    const placed = ok(await orderAs(first, "r1"));
    const friend = newPhone("friend");
    expect(await joinAs(friend)).toEqual({ ok: true, access: "approved" });
    expect((await stateFor(friend))?.orders.map((o) => o.id)).toEqual([placed.orderId]);
    expect((await orderAs(friend, "r2")).ok).toBe(true);
    expect((await stateFor(first))?.orders).toHaveLength(2);
  });

  it("joining a table nobody has ordered at yet is refused, not faked", async () => {
    expect((await joinAs(newPhone("p"))).ok).toBe(false);
    expect(await db.seatDevice.count()).toBe(0);
  });

  it("a waiter can still seat a table by hand; a guest's first phone then joins it", async () => {
    await signInAs(w.staff.waiter.id);
    await claimTable(w.tables[0].id);
    const p = newPhone("p");
    expect(await joinAs(p)).toEqual({ ok: true, access: "approved" });
    expect((await orderAs(p)).ok).toBe(true);
    expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).claimedById).toBe(w.staff.waiter.id);
  });

  it("a script cannot flood a table: phones and open orders are capped", async () => {
    const first = newPhone("first");
    ok(await orderAs(first, "o0"));
    for (let i = 1; i < MAX_PHONES_PER_SEATING; i++) expect((await joinAs(newPhone(`m${i}`))).ok).toBe(true);
    expect((await joinAs(newPhone("one-too-many"))).ok).toBe(false);
    expect((await orderAs(newPhone("one-too-many-2"), "x")).ok).toBe(false);
    // open orders: 1 so far, up to 10
    for (let i = 1; i < 10; i++) expect((await orderAs(first, `o${i}`)).ok, `order ${i}`).toBe(true);
    expect((await orderAs(first, "o10")).ok).toBe(false);
    expect(await db.order.count({ where: { closedAt: null } })).toBe(10);
  });
});

describe("one table's phones cannot touch another party's orders", () => {
  it("a phone that never ordered (or has a forged cookie) sees no orders and cannot pay for or review someone else's", async () => {
    const owner = newPhone("owner");
    const placed = ok(await orderAs(owner, "r1"));
    const stranger = newPhone("stranger");
    const forged = newPhone("forged");
    forged.jar.set(`zs_${qr()}`, "not-a-real-token");
    for (const p of [stranger, forged]) {
      const s = await stateFor(p);
      expect(s?.access).toBe("none");
      expect(s?.order).toBeNull();
      expect(s?.orders).toEqual([]);
    }
    await advanceTo(w, placed.orderId, "AWAITING_PAYMENT");
    expect((await stranger.as(() => claimPayment(qr(), placed.orderId))).ok).toBe(false);
    expect((await forged.as(() => submitReview(qr(), placed.orderId, 1, "x"))).ok).toBe(false);
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).paymentClaimedAt).toBeNull();
  });

  it("a cookie from table 1 does nothing at table 2: that phone gets its own seating there", async () => {
    const p = newPhone("p");
    const one = ok(await orderAs(p, "r1"));
    const token = p.jar.get(`zs_${qr()}`)!;
    p.jar.set(`zs_${qr(1)}`, token); // the phone tries table 1's secret at table 2
    expect((await stateFor(p, 1))?.access).toBe("none");
    const two = ok(await orderAs(p, "r2", 1));
    expect(two.orderId).not.toBe(one.orderId);
    expect((await stateFor(p, 1))?.orders.map((o) => o.id)).toEqual([two.orderId]);
  });

  it("a finished party's phone cannot see, pay for or review the NEXT party's order", async () => {
    const { a, b, orderA, orderB } = await partyAGoneBOrdered();
    const seenByA = await stateFor(a);
    expect(seenByA?.orders.map((o) => o.id)).toEqual([orderA]); // its own paid order, for the review window
    await advanceTo(w, orderB, "AWAITING_PAYMENT");
    expect((await a.as(() => claimPayment(qr(), orderB))).ok, "old phone flagged the new party's bill as paid").toBe(false);
    await advanceTo(w, orderB, "PAID");
    expect((await a.as(() => submitReview(qr(), orderB, 1, "wrong person"))).ok).toBe(false);
    expect((await b.as(() => submitReview(qr(), orderB, 5, "right person"))).ok).toBe(true);
  });

  it("a finished party's phone does not slip into the next party's table by being open; only ordering again moves it", async () => {
    const { a, orderB } = await partyAGoneBOrdered();
    const r = await joinAs(a);
    expect(r.ok).toBe(false);
    const seen = await stateFor(a);
    expect(seen?.orders.map((o) => o.id)).not.toContain(orderB);
    expect(seen?.access).toBe("none"); // not part of the new party's table
    // a brand-new phone of the next party's group does join
    expect(await joinAs(newPhone("friend of B"))).toEqual({ ok: true, access: "approved" });
  });

  it("a finished party's phone can still review ITS OWN paid order (intended), but not after 6 hours", async () => {
    const { a, orderA } = await partyAGoneBOrdered();
    expect((await a.as(() => submitReview(qr(), orderA, 5, "lovely"))).ok).toBe(true);
    await db.order.update({ where: { id: orderA }, data: { paidAt: new Date(Date.now() - 7 * 3600_000) } });
    expect((await stateFor(a))?.orders.map((o) => o.id)).not.toContain(orderA);
  });

  it("a finished party's phone ordering again starts a NEW seating and gets a new secret", async () => {
    const a = newPhone("A");
    const first = ok(await orderAs(a, "a1"));
    const oldSecret = a.jar.get(`zs_${qr()}`);
    await advanceTo(w, first.orderId, "SERVED");
    await signInAs(w.staff.waiter.id);
    await printAndRelease(first.orderId);
    const second = ok(await orderAs(a, "a2"));
    expect(a.jar.get(`zs_${qr()}`)).not.toBe(oldSecret);
    const rows = await db.order.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows[0].seatingId).not.toBe(rows[1].seatingId);
    expect((await stateFor(a))?.order?.id).toBe(second.orderId);
  });

  it("unknown / regenerated QR token is a clean not-found, and cannot order", async () => {
    expect(await getPublicState("does-not-exist")).toBeNull();
    const old = qr();
    await db.table.update({ where: { id: w.tables[0].id }, data: { qrToken: "newtoken123" } });
    expect(await getPublicState(old)).toBeNull();
    expect((await placeOrder(old, [line(w.menu.espresso.id)])).ok).toBe(false);
    expect(await getPublicState("newtoken123")).not.toBeNull();
  });
});

describe("waiter tools: cancel", () => {
  it("cancel voids an unpaid order: it is not a sale, and the party may order again", async () => {
    const p = newPhone("p");
    const placed = ok(await orderAs(p, "r1"));
    await signInAs(w.staff.kitchen.id);
    expect((await cancelOrder(placed.orderId)).ok, "kitchen must not cancel").toBe(false);
    await signInAs(w.staff.waiter.id);
    expect((await cancelOrder(placed.orderId)).ok).toBe(true);
    expect((await db.order.findUniqueOrThrow({ where: { id: placed.orderId } })).status).toBe("CANCELLED");
    expect((await stateFor(p))?.order).toBeNull();
    expect((await orderAs(p, "r2")).ok).toBe(true);
  });

  it("a walk-out: cancel, then clear, leaves the table free and the sales untouched", async () => {
    const p = newPhone("p");
    const placed = ok(await orderAs(p, "r1"));
    await advanceTo(w, placed.orderId, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await clearTable(w.tables[0].id)).ok).toBe(false); // still refuses while unpaid
    await cancelOrder(placed.orderId);
    expect((await clearTable(w.tables[0].id)).ok).toBe(true);
    expect(await db.order.count({ where: { status: "PAID" } })).toBe(0);
  });

  it("a paid order cannot be cancelled; cancelling twice is refused", async () => {
    const p = newPhone("p");
    const placed = ok(await orderAs(p, "r1"));
    await payAndClear(w, placed.orderId);
    await signInAs(w.staff.waiter.id);
    expect((await cancelOrder(placed.orderId)).ok, "a paid order was cancelled").toBe(false);
    const again = ok(await orderAs(newPhone("q"), "r2"));
    expect((await cancelOrder(again.orderId)).ok).toBe(true);
    expect((await cancelOrder(again.orderId)).ok, "cancelled twice").toBe(false);
  });
});
