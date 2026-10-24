import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { advanceTo, line, orderAt, seat, statusOf, payAndClear } from "../helpers/flow";
import { placeOrder, claimPayment, saveMpesaName, submitReview } from "@/app/order/[qrToken]/actions";
import { advanceOrder, claimTable, clearTable, confirmPayment, printAndRelease } from "@/app/staff/actions";

import { hashPin } from "@/lib/pin";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

describe("B. order/table state machine — happy path", () => {
  it("runs the whole lifecycle and leaves the table reusable", async () => {
    expect((await seat(w)).ok).toBe(true);
    const id = await orderAt(w);
    await advanceTo(w, id, "PAID");
    expect(await statusOf(id)).toBe("PAID");
    expect((await db.order.findUniqueOrThrow({ where: { id } })).paidAt).not.toBeNull();
    expect((await submitReview(w.tables[0].qrToken, id, 5, "great")).ok).toBe(true);
    await signInAs(w.staff.waiter.id);
    expect((await clearTable(w.tables[0].id)).ok).toBe(true);
    const t = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(t.status).toBe("AVAILABLE");
    // a fresh party can use the same table
    await seat(w);
    const id2 = await orderAt(w);
    expect(id2).not.toBe(id);
  });
});

describe("B. invalid transitions are rejected by the server", () => {
  it("the first order at a free table is what seats it (no waiter needed): the table is taken, the order is open for the waiter", async () => {
    const r = await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id)]);
    expect(r.ok).toBe(true);
    const t = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(t.status).toBe("CLAIMED");
    expect(t.seatingId).toBeTruthy();
    expect(t.claimedById).toBeNull();
    expect(await db.order.count({ where: { status: "PLACED", closedAt: null } })).toBe(1);
  });

  it("a seated guest can order again while the first order is open (second round)", async () => {
    await seat(w);
    await orderAt(w);
    const r = await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id)], "round-2");
    expect(r.ok).toBe(true);
    expect(await db.order.count({ where: { closedAt: null } })).toBe(2);
  });

  it("cannot order an empty cart or an unavailable item", async () => {
    await seat(w);
    expect((await placeOrder(w.tables[0].qrToken, [])).ok).toBe(false);
    expect((await placeOrder(w.tables[0].qrToken, [line(w.menu.soldOut.id)])).ok).toBe(false);
    expect(await db.order.count()).toBe(0);
  });

  it("cannot skip steps: only staff move an order, strictly one step at a time; stale `from` is rejected", async () => {
    await seat(w);
    const id = await orderAt(w);
    // nobody signed in, and the retired kitchen account, cannot move an order at all
    await signInAs(null);
    expect((await advanceOrder(id, "PLACED")).ok).toBe(false);
    await signInAs(w.staff.kitchen.id);
    expect((await advanceOrder(id, "PLACED")).ok, "retired kitchen account moved an order").toBe(false);
    expect(await statusOf(id)).toBe("PLACED");
    // the waiter does every step, but never skips one
    await signInAs(w.staff.waiter.id);
    for (const from of ["PREPARING", "READY", "SERVED", "AWAITING_PAYMENT"] as const) {
      expect((await advanceOrder(id, from)).ok, `skipped ahead from ${from} while PLACED`).toBe(false);
    }
    expect(await statusOf(id)).toBe("PLACED");
    expect((await advanceOrder(id, "PLACED")).ok).toBe(true);
    expect(await statusOf(id)).toBe("PREPARING");
    expect((await advanceOrder(id, "PREPARING")).ok).toBe(true);
    expect(await statusOf(id)).toBe("READY");
    // stale/skipped `from` values do nothing
    for (const from of ["PLACED", "PREPARING", "SERVED", "AWAITING_PAYMENT"] as const) {
      const r = await advanceOrder(id, from);
      expect(r.ok, `advance from ${from} while READY`).toBe(false);
    }
    expect(await statusOf(id)).toBe("READY");
  });

  it("cannot confirm payment before payment is requested", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await advanceOrder(id, "AWAITING_PAYMENT")).ok).toBe(false);
    expect(await statusOf(id)).toBe("SERVED");
  });

  it("cannot clear a table with an unpaid order", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "AWAITING_PAYMENT");
    await signInAs(w.staff.waiter.id);
    const r = await clearTable(w.tables[0].id);
    expect(r.ok).toBe(false);
    expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status).toBe("CLAIMED");
    expect((await db.order.findUniqueOrThrow({ where: { id } })).closedAt).toBeNull();
  });

  it("cannot claim a table that is already claimed", async () => {
    await seat(w);
    await signInAs(w.staff.waiter2.id);
    expect((await claimTable(w.tables[0].id)).ok).toBe(false);
  });

  it("customer cannot claim payment before the waiter requests it", async () => {
    await seat(w);
    const id = await orderAt(w);
    expect((await claimPayment(w.tables[0].qrToken, id)).ok).toBe(false);
    await advanceTo(w, id, "SERVED");
    expect((await claimPayment(w.tables[0].qrToken, id)).ok).toBe(false);
  });

  it("the guest's M-Pesa name is saved on every open order of the visit, and only a real name is accepted", async () => {
    await seat(w);
    const a = await orderAt(w);
    const b = await orderAt(w);
    for (const blank of ["", "   ", "A"]) expect((await saveMpesaName(w.tables[0].qrToken, a, blank)).ok).toBe(false);
    expect((await saveMpesaName(w.tables[0].qrToken, a, "  Amina   Yusuf ")).ok).toBe(true);
    for (const id of [a, b]) expect((await db.order.findUniqueOrThrow({ where: { id } })).mpesaName).toBe("Amina Yusuf");
    // a phone that isn't seated at the table can't set it
    const other = await db.order.findFirstOrThrow({ where: { tableId: w.tables[5].id } }).catch(() => null);
    if (other) expect((await saveMpesaName(w.tables[0].qrToken, other.id, "Mallory")).ok).toBe(false);
  });

  it("cannot review a cancelled order, or with invalid stars (a review is allowed from the order screen, paid or not)", async () => {
    await seat(w);
    const id = await orderAt(w);
    await db.order.update({ where: { id }, data: { status: "CANCELLED" } });
    expect((await submitReview(w.tables[0].qrToken, id, 5, "x")).ok).toBe(false);
    await db.order.update({ where: { id }, data: { status: "PAID", paidAt: new Date() } });
    for (const s of [0, 6, -1, NaN, 3.4 * 100]) {
      expect((await submitReview(w.tables[0].qrToken, id, s, "x")).ok, `stars=${s}`).toBe(false);
    }
    expect(await db.review.count()).toBe(0);
  });

  it("review is one-per-order and cannot be attached to another table's order", async () => {
    await seat(w, 0);
    await seat(w, 1);
    const a = await orderAt(w, 0);
    await orderAt(w, 1);
    await advanceTo(w, a, "PAID");
    // table 1's token cannot review table 0's order
    expect((await submitReview(w.tables[1].qrToken, a, 5, "sneaky")).ok).toBe(false);
    expect((await submitReview(w.tables[0].qrToken, a, 4, "ok")).ok).toBe(true);
    await submitReview(w.tables[0].qrToken, a, 1, "second try");
    const reviews = await db.review.findMany();
    expect(reviews).toHaveLength(1);
    expect(reviews[0].stars).toBe(4);
  });

  it("staff of another branch cannot touch this branch's tables/orders", async () => {
    const r2 = await db.restaurant.create({ data: { name: "Other" } });
    const b2 = await db.branch.create({ data: { restaurantId: r2.id, name: "B2" } });
    const { hashPin } = await import("@/lib/pin");
    const outsider = await db.staff.create({ data: { branchId: b2.id, name: "Out", role: "ADMIN", pin: hashPin("9999") } });
    await seat(w);
    const id = await orderAt(w);
    await signInAs(outsider.id);
    expect((await claimTable(w.tables[1].id)).ok).toBe(false);
    expect((await clearTable(w.tables[0].id)).ok).toBe(false);
    expect((await advanceOrder(id, "PLACED")).ok).toBe(false);
    expect(await statusOf(id)).toBe("PLACED");
  });
});

describe("B. full lifecycle helper sanity", () => {
  it("payAndClear frees the table", async () => {
    await seat(w);
    const id = await orderAt(w);
    expect((await payAndClear(w, id)).ok).toBe(true);
  });
});

describe("B. confirming payment straight after Served (the guest pays with the till number on the printed receipt)", () => {
  it("is refused before the order has been served", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(w.staff.waiter.id);
    for (const upTo of [null, "PREPARING", "READY"] as const) {
      if (upTo) await advanceTo(w, id, upTo);
      await signInAs(w.staff.waiter.id);
      expect((await confirmPayment(id)).ok, `confirmed payment while ${await statusOf(id)}`).toBe(false);
    }
    expect(await statusOf(id)).toBe("READY");
    expect((await db.order.findUniqueOrThrow({ where: { id } })).paidAt).toBeNull();
  });

  it("works from SERVED: marks it PAID once, stamps paidAt, and a second confirm (double tap, second waiter) changes nothing", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await confirmPayment(id)).ok).toBe(true);
    const paid = await db.order.findUniqueOrThrow({ where: { id } });
    expect(paid.status).toBe("PAID");
    expect(paid.paidAt).not.toBeNull();
    await signInAs(w.staff.waiter2.id);
    expect((await confirmPayment(id)).ok, "paid twice").toBe(false);
    expect((await db.order.findUniqueOrThrow({ where: { id } })).paidAt?.getTime()).toBe(paid.paidAt!.getTime());
    // the table can now be cleared and the order stays a sale
    await signInAs(w.staff.waiter.id);
    expect((await clearTable(w.tables[0].id)).ok).toBe(true);
    expect(await db.order.count({ where: { status: "PAID" } })).toBe(1);
  });

  it("still works for an order that had already asked for payment", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "AWAITING_PAYMENT");
    await signInAs(w.staff.waiter.id);
    expect((await confirmPayment(id)).ok).toBe(true);
    expect(await statusOf(id)).toBe("PAID");
  });

  it("only waiters and admins can do it: not customers, the retired kitchen account, or another branch", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "SERVED");
    await signInAs(null);
    expect((await confirmPayment(id)).ok).toBe(false);
    await signInAs(w.staff.kitchen.id);
    expect((await confirmPayment(id)).ok).toBe(false);
    const r2 = await db.restaurant.create({ data: { name: "Other" } });
    const b2 = await db.branch.create({ data: { restaurantId: r2.id, name: "B2" } });
    const outsider = await db.staff.create({ data: { branchId: b2.id, name: "Zed", role: "WAITER", pin: hashPin("9090") } });
    await signInAs(outsider.id);
    expect((await confirmPayment(id)).ok, "another branch's waiter confirmed this payment").toBe(false);
    expect(await statusOf(id)).toBe("SERVED");
    await signInAs(w.staff.admin.id);
    expect((await confirmPayment(id)).ok).toBe(true);
  });
});

describe("B. Print receipt: marks the order paid and releases the table in one step", () => {
  const tableRow = () => db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });

  it("is refused until the order has been served; nothing changes", async () => {
    await seat(w);
    const id = await orderAt(w);
    for (const upTo of [null, "PREPARING", "READY"] as const) {
      if (upTo) await advanceTo(w, id, upTo);
      await signInAs(w.staff.waiter.id);
      const r = await printAndRelease(id);
      expect(r.ok, `released the table while ${await statusOf(id)}`).toBe(false);
    }
    expect(await statusOf(id)).toBe("READY");
    expect((await tableRow()).status).toBe("CLAIMED");
    expect((await db.order.findUniqueOrThrow({ where: { id } })).closedAt).toBeNull();
  });

  it("from SERVED: order PAID (counts as a sale), closed, table free and reusable; a second tap does nothing", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await printAndRelease(id)).ok).toBe(true);
    const o = await db.order.findUniqueOrThrow({ where: { id } });
    expect(o.status).toBe("PAID");
    expect(o.paidAt).not.toBeNull();
    expect(o.closedAt).not.toBeNull();
    const t = await tableRow();
    expect([t.status, t.seatingId, t.claimedById]).toEqual(["AVAILABLE", null, null]);
    expect(await db.order.count({ where: { status: "PAID" } })).toBe(1);

    await signInAs(w.staff.waiter2.id);
    expect((await printAndRelease(id)).ok, "released twice").toBe(false);
    expect((await db.order.findUniqueOrThrow({ where: { id } })).paidAt!.getTime()).toBe(o.paidAt!.getTime());

    // the next party can be seated and order straight away
    await seat(w);
    expect((await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id)])).ok).toBe(true);
    expect(await db.order.count({ where: { closedAt: null } })).toBe(1);
  });

  it("also works for an order that already asked for payment, or was already confirmed but not yet cleared", async () => {
    await seat(w);
    const a = await orderAt(w);
    await advanceTo(w, a, "AWAITING_PAYMENT");
    await signInAs(w.staff.waiter.id);
    expect((await printAndRelease(a)).ok).toBe(true);
    expect(await statusOf(a)).toBe("PAID");

    await seat(w);
    const b = await orderAt(w);
    await advanceTo(w, b, "SERVED");
    await signInAs(w.staff.waiter.id);
    await confirmPayment(b);
    const paidAt = (await db.order.findUniqueOrThrow({ where: { id: b } })).paidAt!.getTime();
    expect((await printAndRelease(b)).ok).toBe(true);
    expect((await db.order.findUniqueOrThrow({ where: { id: b } })).paidAt!.getTime(), "paidAt was rewritten").toBe(paidAt);
    expect((await tableRow()).status).toBe("AVAILABLE");
  });

  it("only a waiter or admin of this branch can do it", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "SERVED");
    await signInAs(null);
    expect((await printAndRelease(id)).ok).toBe(false);
    await signInAs(w.staff.kitchen.id);
    expect((await printAndRelease(id)).ok).toBe(false);
    const r2 = await db.restaurant.create({ data: { name: "Other" } });
    const b2 = await db.branch.create({ data: { restaurantId: r2.id, name: "B2" } });
    const outsider = await db.staff.create({ data: { branchId: b2.id, name: "Zed", role: "WAITER", pin: hashPin("9191") } });
    await signInAs(outsider.id);
    expect((await printAndRelease(id)).ok, "another branch released this table").toBe(false);
    expect((await tableRow()).status).toBe("CLAIMED");
    await signInAs(w.staff.admin.id);
    expect((await printAndRelease(id)).ok).toBe(true);
  });
});
