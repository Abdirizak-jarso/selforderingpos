import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, type World } from "../helpers/db";
import { getAnalytics, resolveRange } from "@/lib/analytics";
import { hashPin } from "@/lib/pin";

// 2026-10-10 12:00 in Nairobi (UTC+3, no daylight saving). 10 Oct 2026 is a Saturday.
const NOW = new Date("2026-10-10T09:00:00Z");

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

type Line = { item?: { id: string; name: string } | null; name?: string; price: number; qty: number };
/** Insert an order with exact timestamps. total is always the sum of its lines, like the real app. */
async function order(opts: { status?: "PAID" | "SERVED" | "CANCELLED"; created: string; paid?: string; closed?: string; table?: number; lines: Line[]; branchTables?: { id: string }[] }) {
  const tables = opts.branchTables ?? w.tables;
  const status = opts.status ?? "PAID";
  return db.order.create({
    data: {
      tableId: tables[(opts.table ?? 1) - 1].id,
      status,
      total: opts.lines.reduce((n, l) => n + l.price * l.qty, 0),
      createdAt: new Date(opts.created),
      paidAt: status === "PAID" ? new Date(opts.paid ?? opts.created) : null,
      closedAt: opts.closed ? new Date(opts.closed) : status === "PAID" || status === "CANCELLED" ? new Date(opts.paid ?? opts.closed ?? opts.created) : null,
      items: {
        create: opts.lines.map((l) => ({
          menuItemId: l.item === null ? null : (l.item ?? w.menu.milkTea).id,
          name: l.name ?? (l.item ?? w.menu.milkTea).name,
          unitPrice: l.price,
          quantity: l.qty,
          selectedOptions: {},
        })),
      },
    },
  });
}

describe("analytics: date ranges are Nairobi days", () => {
  it("'7d' is the last 7 Nairobi days including today; the previous period is the 7 days before", () => {
    const r = resolveRange("7d", NOW);
    expect(r.start.toISOString()).toBe("2026-10-03T21:00:00.000Z"); // 4 Oct 00:00 Nairobi
    expect(r.end.toISOString()).toBe("2026-10-10T21:00:00.000Z"); // 11 Oct 00:00 Nairobi
    expect(r.prevStart.toISOString()).toBe("2026-09-26T21:00:00.000Z"); // 27 Sep 00:00 Nairobi
    expect(r.days).toBe(7);
  });
  it("'today' is one Nairobi day, also just after UTC midnight when Nairobi is already on the next date", () => {
    const r = resolveRange("today", new Date("2026-10-10T21:30:00Z")); // 00:30 on 11 Oct in Nairobi
    expect(r.start.toISOString()).toBe("2026-10-10T21:00:00.000Z");
    expect(r.days).toBe(1);
  });
});

describe("analytics: what counts as a sale", () => {
  it("counts only PAID orders paid inside the range, in Nairobi time, to the second", async () => {
    await order({ created: "2026-10-10T20:50:00Z", paid: "2026-10-10T20:59:59Z", lines: [{ price: 450, qty: 2 }] }); // 23:59:59 on the 10th: in
    await order({ created: "2026-10-10T20:55:00Z", paid: "2026-10-10T21:00:00Z", lines: [{ price: 1000, qty: 1 }] }); // 00:00:00 on the 11th: out (after the range)
    await order({ created: "2026-10-03T20:00:00Z", paid: "2026-10-03T21:00:00Z", lines: [{ price: 300, qty: 1 }] }); // 00:00:00 on the 4th: in (first second)
    await order({ created: "2026-10-03T20:00:00Z", paid: "2026-10-03T20:59:59Z", lines: [{ price: 700, qty: 1 }] }); // 23:59:59 on the 3rd: previous period
    await order({ status: "SERVED", created: "2026-10-09T08:00:00Z", lines: [{ price: 9999, qty: 1 }] }); // not paid: never a sale
    const a = await getAnalytics(w.staff.admin.branchId, "7d", NOW);
    expect(a.totals.revenue).toBe(900 + 300);
    expect(a.totals.orders).toBe(2);
    expect(a.totals.itemsSold).toBe(2 + 1);
    expect(a.totals.avgOrder).toBe(600);
    expect(a.previous.revenue).toBe(700);
    expect(a.previous.orders).toBe(1);
    const days = Object.fromEntries(a.daily.map((d) => [d.date, d.revenue]));
    expect(days["2026-10-10"]).toBe(900);
    expect(days["2026-10-04"]).toBe(300);
    expect(days["2026-10-11"]).toBeUndefined();
  });

  it("cancelled orders are reported separately and never counted as sales", async () => {
    await order({ created: "2026-10-09T08:00:00Z", paid: "2026-10-09T08:30:00Z", lines: [{ price: 500, qty: 1 }] });
    await order({ status: "CANCELLED", created: "2026-10-09T09:00:00Z", closed: "2026-10-09T09:05:00Z", lines: [{ price: 800, qty: 2 }] });
    const a = await getAnalytics(w.staff.admin.branchId, "7d", NOW);
    expect([a.totals.revenue, a.totals.orders]).toEqual([500, 1]);
    expect([a.totals.cancelledOrders, a.totals.cancelledValue]).toEqual([1, 1600]);
  });

  it("only this branch's orders are counted", async () => {
    await order({ created: "2026-10-09T08:00:00Z", lines: [{ price: 500, qty: 1 }] });
    const r2 = await db.restaurant.create({ data: { name: "Other" } });
    const b2 = await db.branch.create({ data: { restaurantId: r2.id, name: "B2" } });
    const t2 = await db.table.create({ data: { branchId: b2.id, number: 1, qrToken: "other-branch-token" } });
    await order({ created: "2026-10-09T08:00:00Z", lines: [{ price: 7777, qty: 1 }], branchTables: [t2] });
    expect((await getAnalytics(w.staff.admin.branchId, "7d", NOW)).totals.revenue).toBe(500);
    expect((await getAnalytics(b2.id, "7d", NOW)).totals.revenue).toBe(7777);
  });

  it("an empty period is all zeros (never NaN) with every day present", async () => {
    const a = await getAnalytics(w.staff.admin.branchId, "30d", NOW);
    expect([a.totals.revenue, a.totals.orders, a.totals.avgOrder, a.totals.avgVisitMin]).toEqual([0, 0, 0, 0]);
    expect(a.daily).toHaveLength(30);
    expect(a.daily.every((d) => d.revenue === 0 && d.orders === 0)).toBe(true);
    expect(a.ratings).toMatchObject({ count: 0, average: 0 });
  });
});

describe("analytics: breakdowns", () => {
  it("busiest times: orders are placed into Nairobi weekday x hour", async () => {
    // Saturday 10 Oct, 10:30 Nairobi (07:30 UTC)  and Friday 9 Oct, 23:30 Nairobi (20:30 UTC)
    await order({ created: "2026-10-10T07:30:00Z", paid: "2026-10-10T07:50:00Z", lines: [{ price: 450, qty: 1 }] });
    await order({ created: "2026-10-09T20:30:00Z", paid: "2026-10-09T20:40:00Z", lines: [{ price: 450, qty: 1 }] });
    const a = await getAnalytics(w.staff.admin.branchId, "7d", NOW);
    expect(a.heatmap[5][10]).toBe(1); // Saturday (Mon=0), 10:00
    expect(a.heatmap[4][23]).toBe(1); // Friday, 23:00 (this would be Saturday 02:00 in UTC+0 terms: the zone matters)
    expect(a.heatmap.flat().reduce((x, y) => x + y, 0)).toBe(2);
    expect(a.byHour[10]).toBe(1);
    expect(a.byHour[23]).toBe(1);
  });

  it("top items by quantity, with revenue and category; removed menu items keep their name under 'Removed items'", async () => {
    await order({ created: "2026-10-09T08:00:00Z", lines: [{ item: w.menu.milkTea, price: 450, qty: 3 }, { item: w.menu.espresso, price: 250, qty: 1 }] });
    await order({ created: "2026-10-09T09:00:00Z", lines: [{ item: w.menu.milkTea, price: 450, qty: 2 }, { item: null, name: "Old Mango Shake", price: 500, qty: 4 }] });
    const a = await getAnalytics(w.staff.admin.branchId, "7d", NOW);
    // ranked by quantity: milk tea sold 5, the removed mango shake 4, espresso 1
    expect(a.topItems.map((i) => [i.name, i.quantity])).toEqual([[w.menu.milkTea.name, 5], ["Old Mango Shake", 4], [w.menu.espresso.name, 1]]);
    expect(a.topItems[1]).toMatchObject({ revenue: 2000, category: "Removed items" });
    const tea = a.topItems[0];
    expect([tea.quantity, tea.revenue, tea.category]).toEqual([5, 2250, "Drinks"]);
    const cat = Object.fromEntries(a.categories.map((c) => [c.name, c.revenue]));
    expect(cat["Drinks"]).toBe(2250 + 250);
    expect(cat["Removed items"]).toBe(2000);
  });

  it("two menu items with the same name stay separate rows", async () => {
    const hot = await db.menuCategory.create({ data: { restaurantId: w.restaurant.id, name: "Hot", sortOrder: 9 } });
    const hotLatte = await db.menuItem.create({ data: { categoryId: hot.id, name: w.menu.espresso.name, price: 300 } });
    await order({ created: "2026-10-09T08:00:00Z", lines: [{ item: w.menu.espresso, price: 250, qty: 1 }, { item: hotLatte, price: 300, qty: 1 }] });
    const a = await getAnalytics(w.staff.admin.branchId, "7d", NOW);
    expect(a.topItems.filter((i) => i.name === w.menu.espresso.name)).toHaveLength(2);
  });

  it("revenue by table, visit length (placed -> paid) and ratings", async () => {
    await order({ table: 3, created: "2026-10-09T08:00:00Z", paid: "2026-10-09T08:30:00Z", lines: [{ price: 450, qty: 2 }] });
    await order({ table: 3, created: "2026-10-09T10:00:00Z", paid: "2026-10-09T11:00:00Z", lines: [{ price: 100, qty: 1 }] });
    const o = await order({ table: 5, created: "2026-10-09T12:00:00Z", paid: "2026-10-09T12:10:00Z", lines: [{ price: 250, qty: 1 }] });
    const orders = await db.order.findMany({ orderBy: { createdAt: "asc" } });
    await db.review.create({ data: { orderId: orders[0].id, stars: 5, createdAt: new Date("2026-10-09T09:00:00Z") } });
    await db.review.create({ data: { orderId: o.id, stars: 3, createdAt: new Date("2026-10-09T13:00:00Z") } });
    const a = await getAnalytics(w.staff.admin.branchId, "7d", NOW);
    expect(a.tables).toEqual([{ number: 3, revenue: 1000, orders: 2 }, { number: 5, revenue: 250, orders: 1 }]);
    expect(a.totals.avgVisitMin).toBeCloseTo((30 + 60 + 10) / 3, 5);
    expect(a.totals.medianVisitMin).toBe(30);
    expect(a.ratings.count).toBe(2);
    expect(a.ratings.average).toBe(4);
    expect(a.ratings.distribution).toEqual([0, 0, 1, 0, 1]);
  });
});

describe("analytics: every breakdown adds up to the headline numbers", () => {
  it("daily, category, table and heatmap totals all equal the totals, for a busy mixed period", async () => {
    let n = 0;
    for (let day = 0; day < 20; day++) {
      for (let k = 0; k < 4; k++) {
        const created = new Date(Date.UTC(2026, 8, 21 + day, 3 + k * 4, (n * 7) % 60)); // 21 Sep .. 10 Oct: inside every range
        const paid = new Date(created.getTime() + (10 + (n % 25)) * 60_000);
        const lines: Line[] = [
          { item: n % 2 ? w.menu.milkTea : w.menu.matcha, price: n % 2 ? 450 : 500, qty: 1 + (n % 3) },
          ...(n % 5 === 0 ? [{ item: w.menu.espresso, price: 250, qty: 2 } as Line] : []),
          ...(n % 7 === 0 ? [{ item: null, name: "Gone Item", price: 123, qty: 1 } as Line] : []),
        ];
        await order({ created: created.toISOString(), paid: paid.toISOString(), table: 1 + (n % 6), lines });
        if (n % 9 === 0) await order({ status: "SERVED", created: created.toISOString(), lines: [{ price: 555, qty: 1 }] });
        if (n % 11 === 0) await order({ status: "CANCELLED", created: created.toISOString(), closed: paid.toISOString(), lines: [{ price: 321, qty: 1 }] });
        n++;
      }
    }
    for (const range of ["7d", "30d", "90d"] as const) {
      const a = await getAnalytics(w.staff.admin.branchId, range, NOW);
      const sum = (xs: number[]) => xs.reduce((x, y) => x + y, 0);
      expect(sum(a.daily.map((d) => d.revenue)), `${range}: daily`).toBe(a.totals.revenue);
      expect(sum(a.daily.map((d) => d.orders)), `${range}: daily orders`).toBe(a.totals.orders);
      expect(sum(a.categories.map((c) => c.revenue)), `${range}: categories`).toBe(a.totals.revenue);
      expect(sum(a.tables.map((t) => t.revenue)), `${range}: tables`).toBe(a.totals.revenue);
      expect(sum(a.heatmap.flat()), `${range}: heatmap`).toBe(a.totals.orders);
      expect(sum(a.byHour), `${range}: by hour`).toBe(a.totals.orders);
      expect(sum(a.allItems.map((i) => i.revenue)), `${range}: items revenue`).toBe(a.totals.revenue);
      expect(sum(a.allItems.map((i) => i.quantity)), `${range}: items qty`).toBe(a.totals.itemsSold);
      expect(a.totals.revenue).toBeGreaterThan(0);
    }
    // the same totals straight from the database, an independent check
    const a30 = await getAnalytics(w.staff.admin.branchId, "30d", NOW);
    const r = resolveRange("30d", NOW);
    const direct = await db.order.aggregate({ where: { status: "PAID", paidAt: { gte: r.start, lt: r.end } }, _sum: { total: true }, _count: true });
    expect([a30.totals.revenue, a30.totals.orders]).toEqual([direct._sum.total, direct._count]);
    void hashPin;
  });
});
