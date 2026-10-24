import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "./db";

/**
 * Admin analytics. How the numbers are defined (shown to the admin on the page too):
 *  - A SALE is an order with status PAID, placed in the day it was PAID (paidAt), in Nairobi time (UTC+3, no DST).
 *    Unpaid and cancelled orders are never sales. Cancelled orders are reported separately (by the day they were cancelled).
 *  - Item and category figures use the name and price saved on each order line, so menu edits never change history;
 *    lines whose menu item was deleted are grouped under "Removed items".
 *  - "Busiest times" place each paid order at the Nairobi weekday and hour it was PLACED.
 *  - Visit length is the time from the order being placed to it being paid.
 * Everything is scoped to one branch.
 */

export type RangeKey = "today" | "7d" | "30d" | "90d";
export const RANGES: { key: RangeKey; label: string; days: number }[] = [
  { key: "today", label: "Today", days: 1 },
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "90d", label: "Last 90 days", days: 90 },
];

const OFFSET_MS = 3 * 3600_000; // Nairobi
const DAY_MS = 24 * 3600_000;

const nairobiMidnight = (d: Date) => {
  const local = new Date(d.getTime() + OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - OFFSET_MS);
};

export function resolveRange(key: RangeKey, now = new Date()) {
  const def = RANGES.find((r) => r.key === key) ?? RANGES[2];
  const end = new Date(nairobiMidnight(now).getTime() + DAY_MS); // the start of tomorrow
  const start = new Date(end.getTime() - def.days * DAY_MS);
  return { key: def.key, label: def.label, days: def.days, start, end, prevStart: new Date(start.getTime() - def.days * DAY_MS), prevEnd: start };
}
export const parseRange = (v?: string): RangeKey => (RANGES.some((r) => r.key === v) ? (v as RangeKey) : "30d");

// A timestamp column (stored as UTC) as a Nairobi wall-clock time.
const nairobi = (col: string) => Prisma.raw(`(${col} AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Nairobi')`);
const n = (v: unknown) => Number(v ?? 0);
// A date as a UTC wall-clock timestamp, to compare with the (UTC) timestamp columns. Passing a Date straight in would be
// converted using the database session's TimeZone, which differs between servers (local: Nairobi, Neon: GMT).
const utc = (d: Date) => Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

export type Totals = { revenue: number; orders: number; itemsSold: number; avgOrder: number };
export type Analytics = {
  range: ReturnType<typeof resolveRange>;
  totals: Totals & { avgVisitMin: number; medianVisitMin: number; cancelledOrders: number; cancelledValue: number };
  previous: Totals;
  daily: { date: string; revenue: number; orders: number }[];
  /** orders placed per [weekday Mon=0..Sun=6][hour 0..23] */
  heatmap: number[][];
  byHour: number[];
  topItems: ItemRow[];
  allItems: ItemRow[];
  categories: { name: string; revenue: number; quantity: number }[];
  tables: { number: number; revenue: number; orders: number }[];
  ratings: { count: number; average: number; distribution: number[] };
};
export type ItemRow = { name: string; category: string; quantity: number; revenue: number };

async function totalsFor(branchId: string, start: Date, end: Date) {
  const [[o], [i]] = await Promise.all([
    prisma.$queryRaw<{ orders: bigint; revenue: bigint; avg_visit: number; median_visit: number }[]>(Prisma.sql`
      SELECT COUNT(*) AS orders, COALESCE(SUM(o.total), 0)::bigint AS revenue,
             COALESCE(AVG(EXTRACT(EPOCH FROM (o."paidAt" - o."createdAt")) / 60), 0)::float AS avg_visit,
             COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (o."paidAt" - o."createdAt")) / 60), 0)::float AS median_visit
      FROM "Order" o JOIN "Table" t ON t.id = o."tableId"
      WHERE o.status = 'PAID' AND o."paidAt" >= ${utc(start)} AND o."paidAt" < ${utc(end)} AND t."branchId" = ${branchId}`),
    prisma.$queryRaw<{ qty: bigint }[]>(Prisma.sql`
      SELECT COALESCE(SUM(oi.quantity), 0)::bigint AS qty
      FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" JOIN "Table" t ON t.id = o."tableId"
      WHERE o.status = 'PAID' AND o."paidAt" >= ${utc(start)} AND o."paidAt" < ${utc(end)} AND t."branchId" = ${branchId}`),
  ]);
  const orders = n(o.orders);
  const revenue = n(o.revenue);
  return {
    orders,
    revenue,
    itemsSold: n(i.qty),
    avgOrder: orders ? Math.round(revenue / orders) : 0,
    avgVisitMin: n(o.avg_visit),
    medianVisitMin: n(o.median_visit),
  };
}

export async function getAnalytics(branchId: string, key: RangeKey, now = new Date()): Promise<Analytics> {
  const range = resolveRange(key, now);
  const { start, end } = range;
  const paidInRange = Prisma.sql`o.status = 'PAID' AND o."paidAt" >= ${utc(start)} AND o."paidAt" < ${utc(end)} AND t."branchId" = ${branchId}`;

  const [current, previous, dailyRows, heatRows, itemRows, tableRows, ratingRows, cancelled] = await Promise.all([
    totalsFor(branchId, start, end),
    totalsFor(branchId, range.prevStart, range.prevEnd),
    prisma.$queryRaw<{ day: string; orders: bigint; revenue: bigint }[]>(Prisma.sql`
      SELECT to_char(${nairobi('o."paidAt"')}, 'YYYY-MM-DD') AS day, COUNT(*) AS orders, SUM(o.total)::bigint AS revenue
      FROM "Order" o JOIN "Table" t ON t.id = o."tableId" WHERE ${paidInRange} GROUP BY 1`),
    prisma.$queryRaw<{ dow: number; hour: number; orders: bigint }[]>(Prisma.sql`
      SELECT EXTRACT(ISODOW FROM ${nairobi('o."createdAt"')})::int AS dow, EXTRACT(HOUR FROM ${nairobi('o."createdAt"')})::int AS hour, COUNT(*) AS orders
      FROM "Order" o JOIN "Table" t ON t.id = o."tableId" WHERE ${paidInRange} GROUP BY 1, 2`),
    prisma.$queryRaw<{ name: string; category: string; qty: bigint; revenue: bigint }[]>(Prisma.sql`
      SELECT oi.name AS name, COALESCE(c.name, 'Removed items') AS category, SUM(oi.quantity)::bigint AS qty, SUM(oi."unitPrice" * oi.quantity)::bigint AS revenue
      FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" JOIN "Table" t ON t.id = o."tableId"
      LEFT JOIN "MenuItem" mi ON mi.id = oi."menuItemId" LEFT JOIN "MenuCategory" c ON c.id = mi."categoryId"
      WHERE ${paidInRange}
      GROUP BY oi."menuItemId", oi.name, c.name ORDER BY qty DESC, revenue DESC, oi.name`),
    prisma.$queryRaw<{ number: number; orders: bigint; revenue: bigint }[]>(Prisma.sql`
      SELECT t.number AS number, COUNT(*) AS orders, SUM(o.total)::bigint AS revenue
      FROM "Order" o JOIN "Table" t ON t.id = o."tableId" WHERE ${paidInRange} GROUP BY t.number ORDER BY revenue DESC, t.number`),
    prisma.$queryRaw<{ stars: number; count: bigint }[]>(Prisma.sql`
      SELECT r.stars AS stars, COUNT(*) AS count
      FROM "Review" r JOIN "Order" o ON o.id = r."orderId" JOIN "Table" t ON t.id = o."tableId"
      WHERE r."createdAt" >= ${utc(start)} AND r."createdAt" < ${utc(end)} AND t."branchId" = ${branchId} GROUP BY r.stars`),
    prisma.$queryRaw<{ orders: bigint; value: bigint }[]>(Prisma.sql`
      SELECT COUNT(*) AS orders, COALESCE(SUM(o.total), 0)::bigint AS value
      FROM "Order" o JOIN "Table" t ON t.id = o."tableId"
      WHERE o.status = 'CANCELLED' AND o."closedAt" >= ${utc(start)} AND o."closedAt" < ${utc(end)} AND t."branchId" = ${branchId}`),
  ]);

  // every day in the range, including quiet ones, in Nairobi dates
  const byDay = new Map(dailyRows.map((r) => [r.day, r]));
  const daily = Array.from({ length: range.days }, (_, i) => {
    const date = new Date(start.getTime() + i * DAY_MS + OFFSET_MS).toISOString().slice(0, 10);
    const row = byDay.get(date);
    return { date, revenue: n(row?.revenue), orders: n(row?.orders) };
  });

  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  for (const r of heatRows) heatmap[r.dow - 1][r.hour] = n(r.orders);
  const byHour = Array.from({ length: 24 }, (_, h) => heatmap.reduce((sum, row) => sum + row[h], 0));

  const allItems: ItemRow[] = itemRows.map((r) => ({ name: r.name, category: r.category, quantity: n(r.qty), revenue: n(r.revenue) }));
  const catMap = new Map<string, { revenue: number; quantity: number }>();
  for (const i of allItems) {
    const c = catMap.get(i.category) ?? { revenue: 0, quantity: 0 };
    c.revenue += i.revenue;
    c.quantity += i.quantity;
    catMap.set(i.category, c);
  }
  const categories = Array.from(catMap, ([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));

  const distribution = [0, 0, 0, 0, 0];
  for (const r of ratingRows) distribution[r.stars - 1] = n(r.count);
  const ratingCount = distribution.reduce((x, y) => x + y, 0);
  const ratingSum = distribution.reduce((s, c, i) => s + c * (i + 1), 0);

  const { avgVisitMin, medianVisitMin, ...currentTotals } = current;
  const { avgVisitMin: _a, medianVisitMin: _m, ...previousTotals } = previous;
  void _a;
  void _m;
  return {
    range,
    totals: { ...currentTotals, avgVisitMin, medianVisitMin, cancelledOrders: n(cancelled[0]?.orders), cancelledValue: n(cancelled[0]?.value) },
    previous: previousTotals,
    daily,
    heatmap,
    byHour,
    topItems: allItems.slice(0, 10),
    allItems,
    categories,
    tables: tableRows.map((r) => ({ number: r.number, revenue: n(r.revenue), orders: n(r.orders) })),
    ratings: { count: ratingCount, average: ratingCount ? ratingSum / ratingCount : 0, distribution },
  };
}
