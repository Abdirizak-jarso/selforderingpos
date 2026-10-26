import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { advanceTo, line, seat } from "../helpers/flow";
import { clearSession } from "../helpers/session";
import { placeOrder } from "@/app/order/[qrToken]/actions";
import { cancelOrder, placeWaiterOrder, recordWaste } from "@/app/staff/actions";
import * as admin from "@/app/staff/admin/actions";
import { getTableWithMenu } from "@/lib/public";
import { VOID_REASONS } from "@/lib/orders";
import { averageCost, reorderQty } from "@/lib/stock";

const fd = (o: Record<string, string | number>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, String(v));
  return f;
};

let w: World;
let croissant: { id: string };
let donut: { id: string };

/** A counted croissant (one count) and a counted donut (one count per flavour), straight in the database. */
async function seedStock(qty = 5) {
  const cat = await db.menuCategory.findFirstOrThrow();
  croissant = await db.menuItem.create({ data: { categoryId: cat.id, name: "Butter Croissant", price: 350, trackStock: true } });
  await db.stockLevel.create({ data: { menuItemId: croissant.id, variant: "", qty } });
  donut = await db.menuItem.create({
    data: { categoryId: cat.id, name: "Donut", price: 350, trackStock: true, stockOption: "Flavor", options: { create: { name: "Flavor", choices: ["Caramel", "Pistachio"] } } },
  });
  await db.stockLevel.createMany({ data: [{ menuItemId: donut.id, variant: "Caramel", qty: 2 }, { menuItemId: donut.id, variant: "Pistachio", qty: 0 }] });
}
const qtyOf = async (id: string, variant = "") => (await db.stockLevel.findUniqueOrThrow({ where: { menuItemId_variant: { menuItemId: id, variant } } })).qty;

beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
  await seedStock();
});

describe("inventory: guests ordering counted items", () => {
  it("takes the ordered quantity off the count and logs a SALE against the order", async () => {
    await seat(w);
    const res = await placeOrder(w.tables[0].qrToken, [line(croissant.id, 2)]);
    expect(res.ok).toBe(true);
    expect(await qtyOf(croissant.id)).toBe(3);
    const moves = await db.stockMovement.findMany({ where: { menuItemId: croissant.id } });
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ delta: -2, qtyAfter: 3, reason: "SALE", itemName: "Butter Croissant" });
    expect(moves[0].orderId).toBe((res as { orderId: string }).orderId);
  });

  it("refuses more than is left, says how many remain, and changes nothing (the whole order rolls back)", async () => {
    await seat(w);
    const res = await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id, 1), line(croissant.id, 6)]);
    expect(res).toEqual({ ok: false, error: "Only 5 Butter Croissant left." });
    expect(await db.order.count()).toBe(0);
    expect(await qtyOf(croissant.id)).toBe(5);
    expect(await db.stockMovement.count()).toBe(0);
  });

  it("two guests ordering the last one at once: exactly one gets it", async () => {
    await db.stockLevel.update({ where: { menuItemId_variant: { menuItemId: croissant.id, variant: "" } }, data: { qty: 1 } });
    await seat(w);
    await seat(w, 1);
    const [a, b] = await Promise.all([placeOrder(w.tables[0].qrToken, [line(croissant.id)]), placeOrder(w.tables[1].qrToken, [line(croissant.id)])]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(await qtyOf(croissant.id)).toBe(0);
    expect(await db.order.count()).toBe(1);
  });

  it("counts each flavour separately and names the flavour that has run out", async () => {
    await seat(w);
    expect(await placeOrder(w.tables[0].qrToken, [line(donut.id, 1, { Flavor: "Caramel" })])).toMatchObject({ ok: true });
    expect(await qtyOf(donut.id, "Caramel")).toBe(1);
    expect(await qtyOf(donut.id, "Pistachio")).toBe(0);
    expect(await placeOrder(w.tables[0].qrToken, [line(donut.id, 1, { Flavor: "Pistachio" })])).toEqual({ ok: false, error: "Donut (Pistachio) is sold out." });
  });

  it("leaves uncounted items alone", async () => {
    await seat(w);
    expect((await placeOrder(w.tables[0].qrToken, [line(w.menu.espresso.id, 5)])).ok).toBe(true);
    expect(await db.stockMovement.count()).toBe(0);
  });
});

describe("inventory: what the guest menu shows", () => {
  it("says only N left when low, sold out at zero, and lists the flavours that ran out", async () => {
    const menu = async () => (await getTableWithMenu(w.tables[0].qrToken))!.menu.flatMap((c) => c.items);
    let items = await menu();
    const find = (name: string) => items.find((i) => i.name === name)!;
    expect(find("Butter Croissant")).toMatchObject({ available: true, left: null }); // 5 left: plenty
    expect(find("Donut")).toMatchObject({ available: true, outChoices: ["Pistachio"], stockOption: "Flavor" });
    await db.stockLevel.update({ where: { menuItemId_variant: { menuItemId: croissant.id, variant: "" } }, data: { qty: 2 } });
    items = await menu();
    expect(find("Butter Croissant")).toMatchObject({ available: true, left: 2 });
    await db.stockLevel.update({ where: { menuItemId_variant: { menuItemId: croissant.id, variant: "" } }, data: { qty: 0 } });
    items = await menu();
    expect(find("Butter Croissant")).toMatchObject({ available: false, left: null });
    // every flavour at zero: the whole item is sold out
    await db.stockLevel.update({ where: { menuItemId_variant: { menuItemId: donut.id, variant: "Caramel" } }, data: { qty: 0 } });
    expect((await menu()).find((i) => i.name === "Donut")!.available).toBe(false);
  });
});

describe("inventory: waiter orders", () => {
  it("is refused when short, flagged as a stock problem; 'sell anyway' goes through and the count goes below zero, noted", async () => {
    await signInAs(w.staff.waiter.id);
    const short = await placeWaiterOrder(w.tables[0].id, [line(croissant.id, 7)]);
    expect(short).toEqual({ ok: false, error: "Only 5 Butter Croissant left.", stock: true });
    expect(await db.order.count()).toBe(0);
    expect((await placeWaiterOrder(w.tables[0].id, [line(croissant.id, 7)], undefined, true)).ok).toBe(true);
    expect(await qtyOf(croissant.id)).toBe(-2);
    expect((await db.stockMovement.findFirstOrThrow({ where: { menuItemId: croissant.id } })).note).toBe("Sold past zero");
  });

  it("a waiter can write off waste but only ever takes stock off, and only for their own branch's items", async () => {
    await signInAs(w.staff.waiter.id);
    const level = await db.stockLevel.findFirstOrThrow({ where: { menuItemId: croissant.id } });
    expect((await recordWaste(level.id, 2, "dropped")).ok).toBe(true);
    expect(await qtyOf(croissant.id)).toBe(3);
    expect(await db.stockMovement.findFirstOrThrow({ where: { reason: "WASTE" } })).toMatchObject({ delta: -2, note: "dropped", staffName: "Amina" });
    expect((await recordWaste(level.id, -4)).ok).toBe(false);
    expect((await recordWaste(level.id, 0)).ok).toBe(false);
    expect((await recordWaste("nope", 1)).ok).toBe(false);
    clearSession();
    expect((await recordWaste(level.id, 1)).ok).toBe(false);
    expect(await qtyOf(croissant.id)).toBe(3);
  });
});

describe("inventory: cancelling and voiding", () => {
  it("a waiter cancelling before the order is served puts the items back, once", async () => {
    await seat(w);
    const orderId = ((await placeOrder(w.tables[0].qrToken, [line(croissant.id, 2)])) as { orderId: string }).orderId;
    expect(await qtyOf(croissant.id)).toBe(3);
    await signInAs(w.staff.waiter.id);
    expect((await cancelOrder(orderId)).ok).toBe(true);
    expect(await qtyOf(croissant.id)).toBe(5);
    expect((await cancelOrder(orderId)).ok).toBe(false); // already cancelled: nothing returned twice
    expect(await qtyOf(croissant.id)).toBe(5);
    expect(await db.stockMovement.findFirstOrThrow({ where: { reason: "RETURN" } })).toMatchObject({ delta: 2, qtyAfter: 5, orderId });
  });

  it("cancelling after it was served keeps the stock deducted (it was used)", async () => {
    await seat(w);
    const orderId = ((await placeOrder(w.tables[0].qrToken, [line(croissant.id, 2)])) as { orderId: string }).orderId;
    await advanceTo(w, orderId, "SERVED");
    await signInAs(w.staff.waiter.id);
    expect((await cancelOrder(orderId)).ok).toBe(true);
    expect(await qtyOf(croissant.id)).toBe(3);
  });

  it("an admin void returns stock for a mistake but not for a guest who left without paying", async () => {
    await seat(w);
    const a = ((await placeOrder(w.tables[0].qrToken, [line(croissant.id, 1)])) as { orderId: string }).orderId;
    await seat(w, 1);
    const b = ((await placeOrder(w.tables[1].qrToken, [line(croissant.id, 2)])) as { orderId: string }).orderId;
    expect(await qtyOf(croissant.id)).toBe(2);
    await signInAs(w.staff.admin.id);
    expect((await admin.voidOrder(a, VOID_REASONS[1]))?.ok).toBe(true); // entered by mistake
    expect(await qtyOf(croissant.id)).toBe(3);
    expect((await admin.voidOrder(b, VOID_REASONS[0]))?.ok).toBe(true); // left without paying
    expect(await qtyOf(croissant.id)).toBe(3);
  });
});

describe("inventory: admin screen actions", () => {
  it("starts counting an item (whole, or per flavour), then restocks, writes off waste and corrects a count, with a history", async () => {
    await signInAs(w.staff.admin.id);
    expect((await admin.startTracking(null, fd({ itemId: w.menu.espresso.id, by: "", qty: 10, lowAt: 3 })))?.ok).toBe(true);
    const level = await db.stockLevel.findFirstOrThrow({ where: { menuItemId: w.menu.espresso.id } });
    expect(level).toMatchObject({ qty: 10, lowAt: 3, variant: "" });
    expect((await admin.startTracking(null, fd({ itemId: w.menu.espresso.id, by: "", qty: 1, lowAt: 0 })))?.ok).toBe(false); // already counted

    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: 5, note: "delivery", lowAt: 3 })))?.ok).toBe(true);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "waste", qty: 2, note: "spoiled", lowAt: 3 })))?.ok).toBe(true);
    expect(await qtyOf(w.menu.espresso.id)).toBe(13);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "count", qty: 11, note: "shelf count", lowAt: 3 })))?.ok).toBe(true);
    expect(await qtyOf(w.menu.espresso.id)).toBe(11);
    const hist = await db.stockMovement.findMany({ where: { menuItemId: w.menu.espresso.id }, orderBy: { createdAt: "asc" } });
    expect(hist.map((m) => [m.reason, m.delta, m.qtyAfter])).toEqual([["COUNT", 10, 10], ["RESTOCK", 5, 15], ["WASTE", -2, 13], ["COUNT", -2, 11]]);

    // low-at can change on its own; bad input is refused
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: "", lowAt: 6 })))?.ok).toBe(true);
    expect((await db.stockLevel.findUniqueOrThrow({ where: { id: level.id } })).lowAt).toBe(6);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "waste", qty: -1, lowAt: 6 })))?.ok).toBe(false);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: "abc", lowAt: 6 })))?.ok).toBe(false);

    // per-flavour: one count for every choice of the option
    expect((await admin.startTracking(null, fd({ itemId: w.menu.milkTea.id, by: "Sugar level", qty: 4, lowAt: 1 })))?.ok).toBe(true);
    const variants = await db.stockLevel.findMany({ where: { menuItemId: w.menu.milkTea.id } });
    expect(variants.length).toBeGreaterThan(1);
    expect(variants.every((v) => v.qty === 4 && v.variant !== "")).toBe(true);

    // stop counting: back to unlimited, history kept
    expect((await admin.stopTracking(w.menu.espresso.id))?.ok).toBe(true);
    expect(await db.stockLevel.count({ where: { menuItemId: w.menu.espresso.id } })).toBe(0);
    expect((await db.menuItem.findUniqueOrThrow({ where: { id: w.menu.espresso.id } })).trackStock).toBe(false);
    expect(await db.stockMovement.count({ where: { menuItemId: w.menu.espresso.id } })).toBeGreaterThan(0);
  });

  it("is admin-only", async () => {
    const level = await db.stockLevel.findFirstOrThrow({ where: { menuItemId: croissant.id } });
    await signInAs(w.staff.waiter.id);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: 5, lowAt: 0 })))?.ok).toBe(false);
    expect((await admin.startTracking(null, fd({ itemId: w.menu.espresso.id, by: "", qty: 5, lowAt: 0 })))?.ok).toBe(false);
    expect((await admin.stopTracking(croissant.id))?.ok).toBe(false);
    expect(await qtyOf(croissant.id)).toBe(5);
  });
});

describe("inventory: deliveries, costs and the shopping list", () => {
  const levelOf = (id: string, variant = "") => db.stockLevel.findUniqueOrThrow({ where: { menuItemId_variant: { menuItemId: id, variant } } });

  it("a delivery adds to the count, remembers supplier and cost, and keeps an average cost", async () => {
    await signInAs(w.staff.admin.id);
    const level = await levelOf(croissant.id); // 5 on hand, no cost yet
    expect((await admin.receiveDelivery(null, fd({ levelId: level.id, qty: 5, unitCost: 100, supplier: "Mama Bakes", note: "invoice 12" })))?.ok).toBe(true);
    expect(await levelOf(croissant.id)).toMatchObject({ qty: 10, unitCost: 100 }); // first cost: taken as is
    expect((await admin.receiveDelivery(null, fd({ levelId: level.id, qty: 10, unitCost: 130, supplier: "Mama Bakes" })))?.ok).toBe(true);
    expect(await levelOf(croissant.id)).toMatchObject({ qty: 20, unitCost: 115 }); // (10×100 + 10×130) / 20
    const m = await db.stockMovement.findFirstOrThrow({ where: { reason: "RESTOCK" }, orderBy: { createdAt: "asc" } });
    expect(m).toMatchObject({ delta: 5, qtyAfter: 10, unitCost: 100, supplier: "Mama Bakes", note: "invoice 12", staffName: "Admin" });
  });

  it("a delivery without a cost changes the count but not the cost; bad numbers are refused", async () => {
    await signInAs(w.staff.admin.id);
    const level = await levelOf(croissant.id);
    await admin.receiveDelivery(null, fd({ levelId: level.id, qty: 5, unitCost: 100 }));
    expect((await admin.receiveDelivery(null, fd({ levelId: level.id, qty: 3, unitCost: "" })))?.ok).toBe(true);
    expect(await levelOf(croissant.id)).toMatchObject({ qty: 13, unitCost: 100 });
    for (const bad of [{ qty: 0 }, { qty: -2 }, { qty: "x" }, { qty: 1, unitCost: -5 }, { qty: 1, unitCost: "1.5" }] as Record<string, string | number>[]) {
      expect((await admin.receiveDelivery(null, fd({ levelId: level.id, ...bad })))?.ok, JSON.stringify(bad)).toBe(false);
    }
    expect((await admin.receiveDelivery(null, fd({ levelId: "nope", qty: 1 })))?.ok).toBe(false);
    expect((await levelOf(croissant.id)).qty).toBe(13);
  });

  it("only an admin can receive a delivery", async () => {
    const level = await levelOf(croissant.id);
    await signInAs(w.staff.waiter.id);
    expect((await admin.receiveDelivery(null, fd({ levelId: level.id, qty: 5, unitCost: 100 })))?.ok).toBe(false);
    expect((await levelOf(croissant.id)).qty).toBe(5);
  });

  it("the average ignores a negative count (an oversold item) and never divides by zero", () => {
    expect(averageCost(-2, 100, 10, 150)).toBe(150);
    expect(averageCost(0, 100, 10, 150)).toBe(150);
    expect(averageCost(10, null, 10, 150)).toBe(150);
    expect(averageCost(10, 100, 10, 130)).toBe(115);
    expect(averageCost(3, 100, 1, 101)).toBe(100); // rounds to whole shillings
  });

  it("the shopping list: only low items, up to the 'order up to' number; nothing without one", () => {
    expect(reorderQty({ qty: 2, lowAt: 3, targetQty: 12 })).toBe(10);
    expect(reorderQty({ qty: 0, lowAt: 3, targetQty: 12 })).toBe(12);
    expect(reorderQty({ qty: -4, lowAt: 3, targetQty: 12 })).toBe(12); // oversold: order a full set, not 16
    expect(reorderQty({ qty: 0, lowAt: 0, targetQty: 6 })).toBe(6); // "low at 0" still flags an item that ran out
    expect(reorderQty({ qty: 8, lowAt: 3, targetQty: 12 })).toBeNull(); // fine
    expect(reorderQty({ qty: 2, lowAt: 3, targetQty: 0 })).toBeNull(); // no target set
  });

  it("'order up to' is saved with the low number, and must be higher than it", async () => {
    await signInAs(w.staff.admin.id);
    const level = await levelOf(croissant.id);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: "", lowAt: 3, targetQty: 12 })))?.ok).toBe(true);
    expect(await levelOf(croissant.id)).toMatchObject({ lowAt: 3, targetQty: 12, qty: 5 });
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: "", lowAt: 3, targetQty: 3 })))?.ok).toBe(false);
    expect((await admin.adjustStock(null, fd({ levelId: level.id, mode: "restock", qty: "", lowAt: 20, targetQty: "" })))?.ok).toBe(false); // would pass the saved target
    expect(await levelOf(croissant.id)).toMatchObject({ lowAt: 3, targetQty: 12 });
    // when starting to count, too
    expect((await admin.startTracking(null, fd({ itemId: w.menu.espresso.id, by: "", qty: 4, lowAt: 5, targetQty: 5 })))?.ok).toBe(false);
    expect((await admin.startTracking(null, fd({ itemId: w.menu.espresso.id, by: "", qty: 4, lowAt: 2, targetQty: 10 })))?.ok).toBe(true);
    expect(await levelOf(w.menu.espresso.id)).toMatchObject({ lowAt: 2, targetQty: 10 });
  });
});
