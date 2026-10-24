import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, asStaff, warmAuth, type World } from "../helpers/db";
import { advanceTo, line, orderAt, seat, statusOf } from "../helpers/flow";
import { placeOrder, claimPayment } from "@/app/order/[qrToken]/actions";
import { advanceOrder, claimTable, clearTable } from "@/app/staff/actions";
import { setItemAvailable, deleteItem } from "@/app/staff/admin/actions";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
  await warmAuth();
});

describe("D. race conditions", () => {
  it("two waiters claim the same table at once: exactly one wins", async () => {
    const t = w.tables[0].id;
    const results = await Promise.all([
      asStaff(w.staff.waiter.id, () => claimTable(t)),
      asStaff(w.staff.waiter2.id, () => claimTable(t)),
      asStaff(w.staff.admin.id, () => claimTable(t)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const row = await db.table.findUniqueOrThrow({ where: { id: t } });
    expect(row.status).toBe("CLAIMED");
    expect([w.staff.waiter.id, w.staff.waiter2.id, w.staff.admin.id]).toContain(row.claimedById);
  });

  it("customer double-tap / network retry of 'Place order' creates one order", async () => {
    await seat(w);
    const cart = [line(w.menu.milkTea.id, 2, { "Sugar level": "50%" })];
    // The phone sends one requestId per cart, so every tap of the same cart is the same order.
    const results = await Promise.all(Array.from({ length: 5 }, () => placeOrder(w.tables[0].qrToken, cart, "one-cart")));
    expect(results.every((r) => r.ok)).toBe(true);
    expect(new Set(results.map((r) => r.ok && r.orderId)).size).toBe(1);
    expect(await db.order.count()).toBe(1);
    expect(await db.orderItem.count()).toBe(1);
  });

  it("a retried request AFTER success reports the existing order instead of an error (idempotency)", async () => {
    await seat(w);
    const cart = [line(w.menu.espresso.id)];
    // The phone sends the same requestId on every attempt for one cart.
    const first = await placeOrder(w.tables[0].qrToken, cart, "req-1");
    // On a flaky network the phone may never have seen `first`'s response, so it retries.
    const retry = await placeOrder(w.tables[0].qrToken, cart, "req-1");
    expect(first.ok).toBe(true);
    expect(retry.ok, "retry of an already-successful order is reported as a failure").toBe(true);
    expect(retry.ok && first.ok && retry.orderId).toBe(first.ok && first.orderId);
    expect(await db.order.count()).toBe(1);
    // A *different* request is a second round: it becomes its own order.
    expect((await placeOrder(w.tables[0].qrToken, cart, "req-2")).ok).toBe(true);
    expect(await db.order.count()).toBe(2);
  });

  it("'I've paid' twice, and waiter confirms twice: paid once, paidAt set once, no error state", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "AWAITING_PAYMENT");
    const claims = await Promise.all([claimPayment(w.tables[0].qrToken, id), claimPayment(w.tables[0].qrToken, id)]);
    expect(claims.every((c) => c.ok)).toBe(true);
    const confirms = await Promise.all([
      asStaff(w.staff.waiter.id, () => advanceOrder(id, "AWAITING_PAYMENT")),
      asStaff(w.staff.waiter2.id, () => advanceOrder(id, "AWAITING_PAYMENT")),
    ]);
    expect(confirms.filter((c) => c.ok)).toHaveLength(1);
    const o = await db.order.findUniqueOrThrow({ where: { id } });
    expect(o.status).toBe("PAID");
    expect(o.paidAt).not.toBeNull();
  });

  it("one waiter marks READY while another tries to mark SERVED at the same instant", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "PREPARING");
    const [k, wt] = await Promise.all([
      asStaff(w.staff.waiter2.id, () => advanceOrder(id, "PREPARING")),
      asStaff(w.staff.waiter.id, () => advanceOrder(id, "READY")),
    ]);
    expect(k.ok).toBe(true);
    const s = await statusOf(id);
    // waiter's action either lost the race (still READY) or ran after it (SERVED) — never skipped a step
    expect(["READY", "SERVED"]).toContain(s);
    if (!wt.ok) expect(s).toBe("READY");
  });

  it("clearing ('Release') and ordering at the same instant never leaves an open order on an AVAILABLE table", async () => {
    for (let i = 0; i < 10; i++) {
      await db.order.deleteMany();
      await db.table.update({ where: { id: w.tables[0].id }, data: { status: "AVAILABLE", claimedById: null } });
      await seat(w);
      await Promise.all([
        placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id)]),
        asStaff(w.staff.waiter.id, () => clearTable(w.tables[0].id)),
      ]);
      const t = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
      const open = await db.order.count({ where: { tableId: t.id, closedAt: null } });
      expect(t.status === "AVAILABLE" && open > 0, `iteration ${i}: AVAILABLE table with ${open} open order(s)`).toBe(false);
    }
  });

  it("concurrent claims of many tables by different waiters stay consistent", async () => {
    const results = await Promise.all(
      w.tables.map((t, i) => asStaff((i % 2 ? w.staff.waiter : w.staff.waiter2).id, () => claimTable(t.id))),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(await db.table.count({ where: { status: "CLAIMED" } })).toBe(20);
  });
});

describe("D. menu changes while a customer's cart is open", () => {
  it("item marked unavailable after being carted: order is refused with a clear message, nothing is created", async () => {
    await seat(w);
    await asStaff(w.staff.admin.id, () => setItemAvailable(w.menu.espresso.id, false));
    const r = await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id), line(w.menu.matcha.id)]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Espresso/);
    expect(await db.order.count()).toBe(0);
  });

  it("item deleted after being carted: refused, not a crash", async () => {
    await seat(w);
    await asStaff(w.staff.admin.id, () => deleteItem(w.menu.espresso.id));
    const r = await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id)]);
    expect(r.ok).toBe(false);
    expect(await db.order.count()).toBe(0);
  });

  it("price changed after carting: the customer is charged the CURRENT server price (never a stale client price)", async () => {
    await seat(w);
    await db.menuItem.update({ where: { id: w.menu.espresso.id }, data: { price: 300 } });
    const id = await orderAt(w, 0, [line(w.menu.espresso.id, 2)]);
    expect((await db.order.findUniqueOrThrow({ where: { id } })).total).toBe(600);
  });

  it("item deleted concurrently with ordering ends in a consistent state", async () => {
    await seat(w);
    const [r] = await Promise.all([
      placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id)]),
      asStaff(w.staff.admin.id, () => deleteItem(w.menu.espresso.id)),
    ]);
    const orders = await db.order.findMany({ include: { items: true } });
    if (r.ok) {
      expect(orders).toHaveLength(1);
      expect(orders[0].items[0].name).toBe("Espresso"); // snapshot survives the delete
    } else {
      expect(orders).toHaveLength(0);
    }
  });
});
