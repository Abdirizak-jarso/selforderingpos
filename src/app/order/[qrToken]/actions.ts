"use server";

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { choiceSurcharge, defaultChoice } from "@/lib/format";
import { deviceFor, inCurrentSeating, joinSeating, newSeatingId, pruneOldDevices, readDeviceToken, REVIEW_WINDOW_MS, seatPhone, setDeviceToken, type JoinResult } from "@/lib/seating";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type CartLine = {
  menuItemId: string;
  quantity: number;
  selectedOptions: Record<string, string>;
  notes?: string;
};

async function tableFor(qrToken: string) {
  return prisma.table.findUnique({ where: { qrToken } });
}

/** A phone joins the table's current seating (every phone that scans the code is let in). */
export async function joinTable(qrToken: string): Promise<JoinResult> {
  return joinSeating(qrToken);
}

const TOO_MANY_PHONES = "Too many phones are connected to this table — please ask a waiter.";
// A guard against a script flooding the waiter's screen with orders from one table.
const MAX_OPEN_ORDERS_PER_TABLE = 10;
const MAX_QTY = 20;
const MAX_LINES = 50;

export async function placeOrder(qrToken: string, cart: CartLine[], requestId?: string): Promise<Result<{ orderId: string }>> {
  const deviceToken = readDeviceToken(qrToken); // read before any await
  if (!Array.isArray(cart) || cart.length === 0) return { ok: false, error: "Your order is empty." };
  if (cart.length > MAX_LINES) return { ok: false, error: "That's a lot of lines — please ask a waiter." };
  if (cart.some((l) => !l || typeof l !== "object" || typeof l.menuItemId !== "string")) {
    return { ok: false, error: "Something is wrong with your order — please refresh and try again." };
  }
  const reqId = typeof requestId === "string" && requestId.length > 0 && requestId.length <= 64 ? requestId : null;

  const table = await tableFor(qrToken);
  if (!table) return { ok: false, error: "Unknown table" };
  const device = await deviceFor(table, deviceToken);

  const ids = Array.from(new Set(cart.map((l) => l.menuItemId)));
  const items = await prisma.menuItem.findMany({
    where: { id: { in: ids }, category: { restaurant: { branches: { some: { id: table.branchId } } } } },
    include: { options: true },
  });
  const byId = new Map(items.map((i) => [i.id, i]));

  const lines: Prisma.OrderItemCreateManyOrderInput[] = [];
  const unavailable: string[] = [];
  for (const line of cart) {
    const item = byId.get(line.menuItemId);
    if (!item || !item.available) {
      unavailable.push(item?.name ?? "An item");
      continue;
    }
    const quantity = Math.floor(Number(line.quantity));
    if (!(quantity >= 1 && quantity <= MAX_QTY)) return { ok: false, error: `Invalid quantity for ${item.name}.` };

    // Only keep options the item actually has, with a valid choice; default the rest.
    const selected: Record<string, string> = {};
    let unitPrice = item.price;
    for (const opt of item.options) {
      const chosen = line.selectedOptions?.[opt.name];
      selected[opt.name] = chosen && opt.choices.includes(chosen) ? chosen : defaultChoice(opt.choices);
      unitPrice += choiceSurcharge(selected[opt.name]);
    }
    const notes = typeof line.notes === "string" ? line.notes.trim().slice(0, 200) : "";
    lines.push({
      menuItemId: item.id,
      name: item.name,
      unitPrice,
      quantity,
      selectedOptions: selected,
      notes: notes || null,
    });
  }
  if (unavailable.length) {
    return { ok: false, error: `Sorry, ${unavailable.join(", ")} ${unavailable.length > 1 ? "are" : "is"} no longer available.` };
  }

  const total = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);

  let newToken: string | null = null;
  let openedSeating: string | null = null;
  try {
    const order = await prisma.$transaction(async (tx) => {
      // Lock the table row so two phones ordering at once can't open two seatings, and the seating can't end mid-order.
      const [locked] = await tx.$queryRaw<{ status: string; seatingId: string | null }[]>`
        SELECT status, "seatingId" FROM "Table" WHERE id = ${table.id} FOR UPDATE`;
      let seatingId = locked?.seatingId ?? null;
      if (locked?.status !== "CLAIMED" || !seatingId) {
        // Nobody has this table yet: the first order is what seats it. The waiter sees the table and the order appear together.
        seatingId = newSeatingId();
        await tx.table.update({ where: { id: table.id }, data: { status: "CLAIMED", seatingId, claimedAt: new Date(), claimedById: null } });
        openedSeating = seatingId;
      }
      // This phone becomes one of the table's phones (it may be new, or left over from an earlier party).
      const seated = await seatPhone(tx, table.id, seatingId, device);
      if (seated === "full") throw new OrderError(TOO_MANY_PHONES);
      newToken = seated;
      // A retry of a request that already succeeded (lost response) gets the same order back.
      if (reqId) {
        const same = await tx.order.findUnique({ where: { seatingId_requestId: { seatingId, requestId: reqId } } });
        if (same) return same;
      }
      if ((await tx.order.count({ where: { tableId: table.id, closedAt: null } })) >= MAX_OPEN_ORDERS_PER_TABLE) {
        throw new OrderError("This table has a lot of orders in progress — please ask a waiter.");
      }
      return tx.order.create({
        data: { tableId: table.id, seatingId, requestId: reqId, total, items: { createMany: { data: lines } } },
      });
    });
    if (newToken) setDeviceToken(qrToken, newToken);
    if (openedSeating) await pruneOldDevices(table.id, openedSeating);
    return { ok: true, orderId: order.id };
  } catch (e) {
    if (e instanceof OrderError) return { ok: false, error: e.message };
    // An item was deleted from the menu between reading it and saving the order.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
      return { ok: false, error: "Sorry, an item in your order is no longer available. Please check your cart." };
    }
    throw e;
  }
}

class OrderError extends Error {}

/** The order, but only for an approved phone of the seating it was placed in. */
async function orderForPhone(qrToken: string, orderId: string, deviceToken: string | null) {
  const table = await tableFor(qrToken);
  if (!table) return null;
  const device = await deviceFor(table, deviceToken);
  if (!device?.approved) return null;
  const order = await prisma.order.findFirst({ where: { id: orderId, tableId: table.id, seatingId: device.seatingId } });
  return order && { order, table, device };
}

export async function claimPayment(qrToken: string, orderId: string): Promise<Result> {
  const found = await orderForPhone(qrToken, orderId, readDeviceToken(qrToken));
  if (!found || !inCurrentSeating(found.table, found.device)) return { ok: false, error: "Order not found" };
  const { order } = found;
  if (order.closedAt) return { ok: false, error: "Order not found" };
  if (order.status !== "AWAITING_PAYMENT") return { ok: false, error: "This order isn't waiting for payment." };
  if (!order.paymentClaimedAt) {
    await prisma.order.update({ where: { id: order.id }, data: { paymentClaimedAt: new Date() } });
  }
  return { ok: true };
}

/** The guest types the name on their M-Pesa account under the Paybill; the waiter sees it next to the table to match the payment. */
export async function saveMpesaName(qrToken: string, orderId: string, mpesaName: string): Promise<Result> {
  const name = String(mpesaName ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (name.length < 2) return { ok: false, error: "Enter the name on your M-Pesa account." };
  const found = await orderForPhone(qrToken, orderId, readDeviceToken(qrToken));
  if (!found || !inCurrentSeating(found.table, found.device)) return { ok: false, error: "Order not found" };
  // One name per visit: every order of this seating that is still open carries it.
  await prisma.order.updateMany({
    where: { tableId: found.table.id, seatingId: found.device.seatingId, closedAt: null, status: { notIn: ["PAID", "CANCELLED"] } },
    data: { mpesaName: name },
  });
  return { ok: true };
}

export async function submitReview(qrToken: string, orderId: string, stars: number, note: string): Promise<Result> {
  const found = await orderForPhone(qrToken, orderId, readDeviceToken(qrToken));
  if (!found) return { ok: false, error: "Order not found" };
  const { order } = found;
  // A guest can rate their visit from the order screen at any point; only a cancelled order has nothing to review.
  if (order.status === "CANCELLED") return { ok: false, error: "This order was cancelled, so there is nothing to review." };
  const since = order.paidAt ?? order.createdAt;
  if (since.getTime() < Date.now() - REVIEW_WINDOW_MS) {
    return { ok: false, error: "Sorry, the time to review this visit has passed." };
  }
  const s = Math.round(Number(stars));
  if (!(s >= 1 && s <= 5)) return { ok: false, error: "Please pick 1 to 5 stars." };
  const trimmed = (note ?? "").trim().slice(0, 1000);
  try {
    await prisma.review.create({ data: { orderId: order.id, stars: s, note: trimmed || null } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: true }; // already reviewed
    throw e;
  }
  return { ok: true };
}
