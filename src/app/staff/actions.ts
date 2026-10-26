"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Prisma, type OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, clearStaffSession, requireStaff, setStaffSession } from "@/lib/auth";
import { hashPin, isValidPin } from "@/lib/pin";
import { TRANSITIONS } from "@/lib/orders";
import { newSeatingId, pruneOldDevices } from "@/lib/seating";
import { revalidateTag } from "next/cache";
import { MENU_TAG } from "@/lib/public";
import { changeStock, returnStock, StockError, takeStock } from "@/lib/stock";
import { COUNTER_SEATING, counterTable, MAX_OPEN_TAKEAWAY } from "@/lib/counter";
import { buildOrderLines, cartError, type CartLine } from "@/lib/orderLines";

type Result = { ok: true } | { ok: false; error: string };
/** A waiter order can also fail because a counted item ran out: the screen then offers "Sell anyway". */
export type OrderResult = { ok: true } | { ok: false; error: string; stock?: boolean };

// PIN guessing throttle, stored in the database so it holds across restarts and serverless instances.
// `x-forwarded-for` is client-controlled unless a trusted proxy overwrites it, so a per-address limit
// alone can be dodged by rotating the header. The global limit cannot: it counts every failed guess.
const PER_IP_MAX = 8;
const PER_IP_WINDOW_MS = 5 * 60_000;
const GLOBAL_MAX = 30;
const GLOBAL_WINDOW_MS = 15 * 60_000;

async function isThrottled(ip: string): Promise<boolean> {
  const now = Date.now();
  const [perIp, global] = await Promise.all([
    prisma.loginFailure.count({ where: { ip, createdAt: { gte: new Date(now - PER_IP_WINDOW_MS) } } }),
    prisma.loginFailure.count({ where: { createdAt: { gte: new Date(now - GLOBAL_WINDOW_MS) } } }),
  ]);
  return perIp >= PER_IP_MAX || global >= GLOBAL_MAX;
}

export async function login(pin: string, next?: string): Promise<Result> {
  const ip = (headers().get("x-forwarded-for")?.split(",")[0]?.trim() || "local").slice(0, 64);
  if (await isThrottled(ip)) return { ok: false, error: "Too many attempts. Wait a few minutes and try again." };

  // A PIN used in more than one branch can't say who is signing in, so it is refused like a wrong PIN.
  const matches = isValidPin(pin) ? await prisma.staff.findMany({ where: { pin: hashPin(pin) }, take: 2 }) : [];
  const staff = matches.length === 1 ? matches[0] : null;
  if (!staff) {
    await prisma.loginFailure.create({ data: { ip } });
    // keep the table small
    await prisma.loginFailure.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } } });
    return { ok: false, error: "Incorrect PIN" };
  }
  if (staff.role === "KITCHEN") {
    // Correct PIN, but there is no kitchen screen any more: say so instead of signing them in to nothing.
    return { ok: false, error: "The kitchen screen has been removed. Ask an admin for a Waiter account." };
  }
  setStaffSession(staff.id, staff.pin);

  const home = staff.role === "ADMIN" ? "/staff/admin" : "/staff/waiter";
  const safeNext = next && next.startsWith("/staff/") && !next.startsWith("/staff/login") ? next : null;
  redirect(safeNext ?? home);
}

export async function logout() {
  clearStaffSession();
  redirect("/staff/login");
}

/** Wraps a staff mutation so auth/validation failures come back as `{ ok: false }`. */
async function run(fn: () => Promise<void>): Promise<Result> {
  try {
    await fn();
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthError || e instanceof ActionError) return { ok: false, error: e.message };
    throw e;
  }
}

class ActionError extends Error {}

async function branchTable(tableId: string, branchId: string) {
  const table = await prisma.table.findFirst({ where: { id: tableId, branchId } });
  if (!table) throw new ActionError("Table not found");
  return table;
}

export async function claimTable(tableId: string): Promise<Result> {
  return run(async () => {
    const staff = await requireStaff("WAITER");
    await branchTable(tableId, staff.branchId);
    const seatingId = newSeatingId();
    const res = await prisma.table.updateMany({
      where: { id: tableId, status: "AVAILABLE" },
      data: { status: "CLAIMED", claimedById: staff.id, claimedAt: new Date(), seatingId },
    });
    if (res.count === 0) throw new ActionError("That table was already claimed.");
    await pruneOldDevices(tableId, seatingId);
  });
}

/**
 * A takeaway customer at the counter, like a normal till: the order is a ticket of its own with no table. `paid` records that
 * they already paid (cash or M-Pesa) when ordering, so handing it over finishes it; otherwise payment is taken at hand-over.
 */
export async function placeTakeawayOrder(
  cart: CartLine[],
  opts: { requestId?: string; customerName?: string; paid?: boolean; sellAnyway?: boolean } = {},
): Promise<OrderResult & { orderId?: string }> {
  let outOfStock = false;
  let stockMatters = false;
  let orderId: string | undefined;
  const res = await run(async () => {
    const staff = await requireStaff("WAITER");
    const invalid = cartError(cart);
    if (invalid) throw new ActionError(invalid);
    const reqId = typeof opts.requestId === "string" && opts.requestId.length > 0 && opts.requestId.length <= 64 ? opts.requestId : null;
    const counter = await counterTable(staff.branchId);
    const built = await buildOrderLines(staff.branchId, cart);
    if (!built.ok) throw new ActionError(built.error);
    const customerName = String(opts.customerName ?? "").replace(/\s+/g, " ").trim().slice(0, 40) || null;
    try {
      await prisma.$transaction(async (tx) => {
        const same = reqId ? await tx.order.findUnique({ where: { seatingId_requestId: { seatingId: COUNTER_SEATING, requestId: reqId } } }) : null;
        if (same) {
          orderId = same.id;
          return;
        }
        if ((await tx.order.count({ where: { tableId: counter.id, closedAt: null } })) >= MAX_OPEN_TAKEAWAY) {
          throw new ActionError("There are a lot of walk-in tickets open. Finish or cancel some first.");
        }
        const created = await tx.order.create({
          data: {
            tableId: counter.id,
            seatingId: COUNTER_SEATING,
            requestId: reqId,
            placedByName: staff.name,
            customerName,
            paidAt: opts.paid ? new Date() : null,
            total: built.total,
            items: { createMany: { data: built.lines } },
          },
        });
        orderId = created.id;
        stockMatters = await takeStock(tx, built.lines, created.id, { staffName: staff.name, allowOversell: opts.sellAnyway === true });
      });
    } catch (e) {
      if (e instanceof StockError) {
        outOfStock = true;
        throw new ActionError(e.message);
      }
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") throw new ActionError("An item in this order is no longer on the menu. Please check it.");
      throw e;
    }
    if (stockMatters) revalidateTag(MENU_TAG);
  });
  return res.ok ? { ...res, orderId } : { ...res, stock: outOfStock };
}

/** The customer paid for a takeaway ticket (cash or M-Pesa) before it was handed over: handing it over will then finish it. */
export async function markTakeawayPaid(orderId: string): Promise<Result> {
  return run(async () => {
    const staff = await requireStaff("WAITER");
    const res = await prisma.order.updateMany({
      where: { id: orderId, closedAt: null, paidAt: null, status: { in: ["PLACED", "PREPARING", "READY"] }, table: { branchId: staff.branchId, isCounter: true } },
      data: { paidAt: new Date() },
    });
    if (res.count === 0) throw new ActionError("This ticket is already paid, handed over, or not a walk-in.");
  });
}

// A guard against a runaway screen flooding one table with orders (same limit the guests' phones have).
const MAX_OPEN_ORDERS_PER_TABLE = 10;

/**
 * A waiter types an order in for a guest: a walk-in, or someone who would rather not use their phone. It is an ordinary
 * order for the table (same prices, same steps, same payment), marked with the waiter's name. A free table is seated by
 * this order, so the waiter does not need to claim it first. `requestId` makes a retried tap return the same order.
 */
export async function placeWaiterOrder(tableId: string, cart: CartLine[], requestId?: string, sellAnyway?: boolean): Promise<OrderResult> {
  let outOfStock = false;
  let stockMatters = false;
  const res = await run(async () => {
    const staff = await requireStaff("WAITER");
    const invalid = cartError(cart);
    if (invalid) throw new ActionError(invalid);
    const reqId = typeof requestId === "string" && requestId.length > 0 && requestId.length <= 64 ? requestId : null;
    const table = await branchTable(tableId, staff.branchId);
    const built = await buildOrderLines(table.branchId, cart);
    if (!built.ok) throw new ActionError(built.error);

    let openedSeating: string | null = null;
    try {
      await prisma.$transaction(async (tx) => {
        // Same lock the guests' phones take, so a phone ordering at the same moment can't open a second seating.
        const [locked] = await tx.$queryRaw<{ status: string; seatingId: string | null }[]>`
          SELECT status, "seatingId" FROM "Table" WHERE id = ${table.id} FOR UPDATE`;
        let seatingId = locked?.seatingId ?? null;
        if (locked?.status !== "CLAIMED" || !seatingId) {
          seatingId = newSeatingId();
          await tx.table.update({ where: { id: table.id }, data: { status: "CLAIMED", seatingId, claimedAt: new Date(), claimedById: staff.id } });
          openedSeating = seatingId;
        }
        if (reqId && (await tx.order.findUnique({ where: { seatingId_requestId: { seatingId, requestId: reqId } } }))) return;
        if ((await tx.order.count({ where: { tableId: table.id, closedAt: null } })) >= MAX_OPEN_ORDERS_PER_TABLE) {
          throw new ActionError("This table has a lot of orders in progress. Finish or clear some first.");
        }
        const created = await tx.order.create({
          data: { tableId: table.id, seatingId, requestId: reqId, placedByName: staff.name, total: built.total, items: { createMany: { data: built.lines } } },
        });
        stockMatters = await takeStock(tx, built.lines, created.id, { staffName: staff.name, allowOversell: sellAnyway === true });
      });
    } catch (e) {
      if (e instanceof StockError) {
        outOfStock = true;
        throw new ActionError(e.message);
      }
      // An item was deleted from the menu between reading it and saving the order.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") throw new ActionError("An item in this order is no longer on the menu. Please check it.");
      throw e;
    }
    if (openedSeating) await pruneOldDevices(table.id, openedSeating);
    if (stockMatters) revalidateTag(MENU_TAG);
  });
  return res.ok ? res : { ...res, stock: outOfStock };
}

export async function clearTable(tableId: string): Promise<Result> {
  return run(async () => {
    const staff = await requireStaff("WAITER");
    await branchTable(tableId, staff.branchId);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Table" WHERE id = ${tableId} FOR UPDATE`;
      const open = await tx.order.findFirst({ where: { tableId, closedAt: null, status: { not: "PAID" } } });
      if (open) throw new ActionError("This table has an unpaid order — confirm payment before clearing.");
      const now = new Date();
      await tx.order.updateMany({ where: { tableId, closedAt: null }, data: { closedAt: now } });
      await tx.table.update({
        where: { id: tableId },
        data: { status: "AVAILABLE", claimedById: null, claimedAt: null, seatingId: null },
      });
    });
  });
}

/** Move an order one step forward. `from` guards against double-taps and stale screens. */
export async function advanceOrder(orderId: string, from: OrderStatus): Promise<Result> {
  return run(async () => {
    const step = TRANSITIONS[from];
    if (!step) throw new ActionError("This order is already complete.");
    const staff = await requireStaff(step.role);
    const res = await prisma.order.updateMany({
      where: { id: orderId, status: from, closedAt: null, table: { branchId: staff.branchId } },
      data: { status: step.next, ...(step.next === "PAID" ? { paidAt: new Date() } : {}) },
    });
    if (res.count === 0) throw new ActionError("This order was already updated — refreshing.");
  });
}

/**
 * The guest paid at the till (using the till number on the printed receipt) and the waiter has checked it.
 * Works straight after SERVED, and for orders that had already asked for payment. Never before the order is served,
 * and never twice (the second call finds nothing to update).
 */
export async function confirmPayment(orderId: string): Promise<Result> {
  return run(async () => {
    const staff = await requireStaff("WAITER");
    const found = await prisma.order.findFirst({ where: { id: orderId, table: { branchId: staff.branchId } }, select: { tableId: true, table: { select: { isCounter: true } } } });
    // A takeaway ticket is paid on its own and is finished once paid; a table pays together: every served order of the table is marked paid.
    const res = found?.table.isCounter
      ? await prisma.order.updateMany({
          where: { id: orderId, status: { in: ["SERVED", "AWAITING_PAYMENT"] }, closedAt: null },
          data: { status: "PAID", paidAt: new Date(), closedAt: new Date() },
        })
      : found
      ? await prisma.order.updateMany({
          where: { tableId: found.tableId, status: { in: ["SERVED", "AWAITING_PAYMENT"] }, closedAt: null },
          data: { status: "PAID", paidAt: new Date() },
        })
      : { count: 0 };
    if (res.count === 0) throw new ActionError("This order can't be marked paid: it has to be served first, or it was already paid.");
  });
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * The receipt of a walk-in ticket, which is the step right after the order is placed (there is no preparing or hand-over
 * step). If the customer already paid, the ticket is paid and finished. Otherwise it waits for "Payment received" with the
 * payment details on the receipt. Printing again changes nothing.
 */
async function walkInReceipt(tx: Tx, order: { id: string; status: OrderStatus; paidAt: Date | null; closedAt: Date | null }) {
  if (order.closedAt || order.status === "CANCELLED") throw new ActionError("This ticket is already closed.");
  const now = new Date();
  if (order.paidAt || order.status === "PAID") {
    await tx.order.update({ where: { id: order.id }, data: { status: "PAID", paidAt: order.paidAt ?? now, closedAt: now } });
  } else if (order.status !== "AWAITING_PAYMENT") {
    await tx.order.update({ where: { id: order.id }, data: { status: "AWAITING_PAYMENT" } });
  }
}

/** A walk-in's "Print receipt": see walkInReceipt. Returns whether the ticket is now finished (it was already paid). */
export async function printWalkInReceipt(orderId: string): Promise<Result & { finished?: boolean }> {
  let finished = false;
  const res = await run(async () => {
    const staff = await requireStaff("WAITER");
    await prisma.$transaction(async (tx) => {
      const order = await tx.order.findFirst({ where: { id: orderId, table: { branchId: staff.branchId, isCounter: true } } });
      if (!order) throw new ActionError("Walk-in ticket not found.");
      await walkInReceipt(tx, order);
      finished = !!order.paidAt || order.status === "PAID";
    });
  });
  return res.ok ? { ...res, finished } : res;
}

/**
 * "Print receipt": the guest has paid, so every order of the table is marked PAID, closed and the table is released
 * for the next guests, all in one step (the receipt itself is printed by the page that opens after this).
 * Only after the order has been served; never twice. An order that was already confirmed but not cleared is released
 * without touching its payment time.
 */
export async function printAndRelease(orderId: string): Promise<Result> {
  return run(async () => {
    const staff = await requireStaff("WAITER");
    await prisma.$transaction(async (tx) => {
      const found = await tx.order.findFirst({ where: { id: orderId, table: { branchId: staff.branchId } }, include: { table: { select: { isCounter: true } } } });
      if (!found) throw new ActionError("Order not found");
      if (found.table.isCounter) return walkInReceipt(tx, found); // a walk-in is a ticket of its own, never a table
      await tx.$queryRaw`SELECT id FROM "Table" WHERE id = ${found.tableId} FOR UPDATE`;
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      if (order.closedAt) throw new ActionError("This table was already released.");
      // The table may hold several orders (second rounds, other phones): all of them go on this one receipt and are settled together.
      const open = await tx.order.findMany({ where: { tableId: order.tableId, closedAt: null } });
      if (open.some((o) => !["SERVED", "AWAITING_PAYMENT", "PAID"].includes(o.status))) {
        throw new ActionError("Serve every order before printing the receipt.");
      }
      const now = new Date();
      await tx.order.updateMany({ where: { tableId: order.tableId, closedAt: null, paidAt: null }, data: { paidAt: now } });
      await tx.order.updateMany({ where: { tableId: order.tableId, closedAt: null }, data: { status: "PAID", closedAt: now } });
      await tx.table.update({
        where: { id: order.tableId },
        data: { status: "AVAILABLE", claimedById: null, claimedAt: null, seatingId: null },
      });
    });
  });
}

/**
 * Void an unpaid order (typed by mistake, customer left). The order leaves the kitchen and waiter
 * screens, never counts as a sale, and the table goes back to "claimed" so the party can re-order
 * or the waiter can clear it.
 */
export async function cancelOrder(orderId: string): Promise<Result> {
  let stockMatters = false;
  const res = await run(async () => {
    const staff = await requireStaff("WAITER");
    await prisma.$transaction(async (tx) => {
      const where = { id: orderId, closedAt: null, status: { notIn: ["PAID", "CANCELLED"] as OrderStatus[] }, table: { branchId: staff.branchId } };
      const before = await tx.order.findFirst({ where, select: { status: true } });
      const done = await tx.order.updateMany({
        where,
        data: { status: "CANCELLED", closedAt: new Date(), voidedAt: new Date(), voidedBy: staff.name, voidReason: "Cancelled by waiter" },
      });
      if (done.count === 0) throw new ActionError("This order can't be cancelled (already paid, cancelled or cleared).");
      // Cancelled before it was served: the items are still there, so they go back on the shelf count.
      if (before && ["PLACED", "PREPARING", "READY"].includes(before.status)) stockMatters = await returnStock(tx, orderId, staff.name);
    });
  });
  if (stockMatters) revalidateTag(MENU_TAG);
  return res;
}

/** A waiter writes off something that was dropped, spoiled or given away. Only ever takes stock off. */
export async function recordWaste(levelId: string, qty: number, note?: string): Promise<Result> {
  let matters = false;
  const res = await run(async () => {
    const staff = await requireStaff("WAITER");
    const n = Math.floor(Number(qty));
    if (!(n >= 1 && n <= 1000)) throw new ActionError("Enter how many were wasted (1 or more).");
    const level = await prisma.stockLevel.findFirst({ where: { id: levelId, menuItem: { category: { restaurant: { branches: { some: { id: staff.branchId } } } } } } });
    if (!level) throw new ActionError("That item is not counted.");
    try {
      await prisma.$transaction((tx) => changeStock(tx, levelId, { mode: "waste", qty: n, note, staffName: staff.name }));
    } catch (e) {
      if (e instanceof StockError) throw new ActionError(e.message);
      throw e;
    }
    matters = true;
  });
  if (matters) revalidateTag(MENU_TAG);
  return res;
}
