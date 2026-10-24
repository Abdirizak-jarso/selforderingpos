import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { advanceTo, orderAt, seat } from "../helpers/flow";
import { voidOrder } from "@/app/staff/admin/actions";
import { cancelOrder } from "@/app/staff/actions";
import { getAnalytics } from "@/lib/analytics";
import { VOID_REASONS } from "@/lib/orders";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

describe("I. voids (Admin → Voids)", () => {
  it("an admin voids an unpaid order: it is cancelled and closed, with the reason, who and when kept", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(w.staff.admin.id);
    const res = await voidOrder(id, VOID_REASONS[1]);
    expect(res?.ok).toBe(true);
    const o = await db.order.findUniqueOrThrow({ where: { id } });
    expect(o.status).toBe("CANCELLED");
    expect(o.closedAt).not.toBeNull();
    expect(o.voidedAt).not.toBeNull();
    expect(o.voidedBy).toBe("Admin");
    expect(o.voidReason).toBe(VOID_REASONS[1]);
  });

  it("a waiter cannot use the admin void", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(w.staff.waiter.id);
    expect((await voidOrder(id, VOID_REASONS[0]))?.ok).toBe(false);
    expect((await db.order.findUniqueOrThrow({ where: { id } })).status).toBe("PLACED");
  });

  it("an admin can void a paid order (it stops being a sale); a voided one or a made-up reason cannot be voided", async () => {
    await seat(w);
    const paid = await orderAt(w);
    await advanceTo(w, paid, "PAID");
    await signInAs(w.staff.admin.id);
    expect((await voidOrder(paid, VOID_REASONS[0]))?.ok).toBe(true);
    expect((await db.order.findUniqueOrThrow({ where: { id: paid } })).status).toBe("CANCELLED");
    expect((await voidOrder(paid, VOID_REASONS[0]))?.ok, "voiding twice").toBe(false);

    const open = await orderAt(w);
    expect((await voidOrder(open, "because I said so"))?.ok).toBe(false);
    expect((await voidOrder(open, VOID_REASONS[0]))?.ok).toBe(true);
    expect((await voidOrder(open, VOID_REASONS[0]))?.ok, "voiding twice").toBe(false);
  });

  it("the waiter's quick cancel records who did it too", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(w.staff.waiter.id);
    expect((await cancelOrder(id)).ok).toBe(true);
    const o = await db.order.findUniqueOrThrow({ where: { id } });
    expect(o.voidedBy).toBe("Amina");
    expect(o.voidReason).toBe("Cancelled by waiter");
  });

  it("a voided order is not a sale", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(w.staff.admin.id);
    await voidOrder(id, VOID_REASONS[0]);
    const a = await getAnalytics(w.branch.id, "today");
    expect(a.totals.revenue).toBe(0);
    expect(a.totals.orders).toBe(0);
    expect(a.totals.cancelledOrders).toBe(1);
  });
});
