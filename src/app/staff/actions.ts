"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { OrderStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, clearStaffSession, requireStaff, setStaffSession } from "@/lib/auth";
import { hashPin, isValidPin } from "@/lib/pin";
import { TRANSITIONS } from "@/lib/orders";
import { newSeatingId, pruneOldDevices } from "@/lib/seating";

type Result = { ok: true } | { ok: false; error: string };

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
    const found = await prisma.order.findFirst({ where: { id: orderId, table: { branchId: staff.branchId } }, select: { tableId: true } });
    // The whole table pays together: every served order of the table is marked paid.
    const res = found
      ? await prisma.order.updateMany({
          where: { tableId: found.tableId, status: { in: ["SERVED", "AWAITING_PAYMENT"] }, closedAt: null },
          data: { status: "PAID", paidAt: new Date() },
        })
      : { count: 0 };
    if (res.count === 0) throw new ActionError("This order can't be marked paid: it has to be served first, or it was already paid.");
  });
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
      const found = await tx.order.findFirst({ where: { id: orderId, table: { branchId: staff.branchId } } });
      if (!found) throw new ActionError("Order not found");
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
  return run(async () => {
    const staff = await requireStaff("WAITER");
    const res = await prisma.order.updateMany({
      where: { id: orderId, closedAt: null, status: { notIn: ["PAID", "CANCELLED"] }, table: { branchId: staff.branchId } },
      data: { status: "CANCELLED", closedAt: new Date(), voidedAt: new Date(), voidedBy: staff.name, voidReason: "Cancelled by waiter" },
    });
    if (res.count === 0) throw new ActionError("This order can't be cancelled (already paid, cancelled or cleared).");
  });
}
