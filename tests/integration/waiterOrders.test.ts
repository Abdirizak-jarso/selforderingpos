import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { advanceTo, line, seat } from "../helpers/flow";
import { clearSession } from "../helpers/session";
import { placeWaiterOrder } from "@/app/staff/actions";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

describe("waiter orders (walk-ins and guests without a phone)", () => {
  it("seats a free table and creates an order with the waiter's name, priced from the menu", async () => {
    await signInAs(w.staff.waiter.id);
    const res = await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id, 3)]);
    expect(res.ok).toBe(true);
    const table = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(table.status).toBe("CLAIMED");
    expect(table.seatingId).toBeTruthy();
    expect(table.claimedById).toBe(w.staff.waiter.id);
    const [order] = await db.order.findMany({ where: { tableId: table.id }, include: { items: true } });
    expect(order).toMatchObject({ status: "PLACED", total: 750, placedByName: "Amina", seatingId: table.seatingId });
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({ name: "Espresso", unitPrice: 250, quantity: 3 });
  });

  it("keeps the options the waiter picked, and defaults the ones left out", async () => {
    await signInAs(w.staff.waiter.id);
    await placeWaiterOrder(w.tables[0].id, [{ ...line(w.menu.milkTea.id, 1, { "Sugar level": "50%" }), notes: "  less ice please " }]);
    const item = await db.orderItem.findFirstOrThrow();
    expect((item.selectedOptions as Record<string, string>)["Sugar level"]).toBe("50%");
    expect(Object.keys(item.selectedOptions as object).length).toBeGreaterThan(1); // the other option got its default
    expect(item.notes).toBe("less ice please");
  });

  it("adds a second order to a table that already has guests, in the same seating", async () => {
    await seat(w);
    const before = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    await signInAs(w.staff.waiter2.id);
    expect((await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)])).ok).toBe(true);
    const after = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(after.seatingId).toBe(before.seatingId);
    expect(after.claimedById).toBe(w.staff.waiter.id); // the waiter who seated them keeps the table
    expect(await db.order.count({ where: { tableId: after.id, placedByName: "Brian" } })).toBe(1);
  });

  it("a retried tap with the same request id does not create a second order", async () => {
    await signInAs(w.staff.waiter.id);
    const cart = [line(w.menu.espresso.id, 2)];
    expect((await placeWaiterOrder(w.tables[0].id, cart, "req-1")).ok).toBe(true);
    expect((await placeWaiterOrder(w.tables[0].id, cart, "req-1")).ok).toBe(true);
    expect(await db.order.count()).toBe(1);
  });

  it("rejects bad carts without creating anything or seating the table", async () => {
    await signInAs(w.staff.waiter.id);
    const bad = async (cart: Parameters<typeof placeWaiterOrder>[1]) => (await placeWaiterOrder(w.tables[0].id, cart)).ok;
    expect(await bad([])).toBe(false);
    expect(await bad([line(w.menu.soldOut.id)])).toBe(false); // sold out
    expect(await bad([line(w.menu.espresso.id, 0)])).toBe(false);
    expect(await bad([line(w.menu.espresso.id, 21)])).toBe(false);
    expect(await bad([line("not-an-item")])).toBe(false);
    expect(await db.order.count()).toBe(0);
    expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status).toBe("AVAILABLE");
  });

  it("is for signed-in staff only, and only for tables of their own branch", async () => {
    clearSession();
    expect((await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)])).ok).toBe(false);
    await signInAs(w.staff.waiter.id);
    expect((await placeWaiterOrder("no-such-table", [line(w.menu.espresso.id)])).ok).toBe(false);
    await signInAs(w.staff.admin.id);
    expect((await placeWaiterOrder(w.tables[1].id, [line(w.menu.espresso.id)])).ok).toBe(true); // an admin can too
    expect(await db.order.count()).toBe(1);
  });

  it("caps the open orders on one table", async () => {
    await signInAs(w.staff.waiter.id);
    for (let i = 0; i < 10; i++) expect((await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)])).ok).toBe(true);
    expect((await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)])).ok).toBe(false);
    expect(await db.order.count()).toBe(10);
  });

  it("a waiter's order follows the normal steps through to paid", async () => {
    await signInAs(w.staff.waiter.id);
    await placeWaiterOrder(w.tables[0].id, [line(w.menu.espresso.id)]);
    const order = await db.order.findFirstOrThrow();
    await advanceTo(w, order.id, "PAID");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PAID");
  });
});
