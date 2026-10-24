import { db, signInAs, type World } from "./db";
import { joinTable, placeOrder, type CartLine } from "@/app/order/[qrToken]/actions";
import { defaultPhoneJar } from "./phones";
import { claimTable, advanceOrder, clearTable } from "@/app/staff/actions";

export const line = (menuItemId: string, quantity = 1, selectedOptions: Record<string, string> = {}): CartLine => ({
  menuItemId,
  quantity,
  selectedOptions,
});

/**
 * A waiter claims the table. By default the customer (the default phone, a brand-new one each time,
 * like a new party) opens the page and joins; pass `{ join: false }` to control phones yourself.
 */
export async function seat(w: World, tableIdx = 0, waiter: "waiter" | "waiter2" = "waiter", opts: { join?: boolean } = {}) {
  await signInAs(w.staff[waiter].id);
  const res = await claimTable(w.tables[tableIdx].id);
  if (res.ok && opts.join !== false) {
    defaultPhoneJar.delete(`zs_${w.tables[tableIdx].qrToken}`);
    const joined = await joinTable(w.tables[tableIdx].qrToken);
    if (!joined.ok || joined.access !== "approved") throw new Error("default phone could not join the seating");
  }
  return res;
}

export async function orderAt(w: World, tableIdx = 0, cart?: CartLine[]) {
  const res = await placeOrder(w.tables[tableIdx].qrToken, cart ?? [line(w.menu.milkTea.id, 2, { "Sugar level": "50%" })]);
  if (!res.ok) throw new Error(`placeOrder failed: ${res.error}`);
  return res.orderId;
}

/** Drive an order through every step up to and including `to`, signing in as whoever the step needs. */
export async function advanceTo(w: World, orderId: string, to: "PREPARING" | "READY" | "SERVED" | "AWAITING_PAYMENT" | "PAID") {
  const steps = [
    ["PLACED", "waiter"],
    ["PREPARING", "waiter"],
    ["READY", "waiter"],
    ["SERVED", "waiter"],
    ["AWAITING_PAYMENT", "waiter"],
  ] as const;
  const order = ["PLACED", "PREPARING", "READY", "SERVED", "AWAITING_PAYMENT", "PAID"];
  const current = order.indexOf(await statusOf(orderId));
  for (const [from, who] of steps) {
    if (order.indexOf(from) < current) continue;
    if (order.indexOf(from) >= order.indexOf(to)) break;
    await signInAs(w.staff[who].id);
    const r = await advanceOrder(orderId, from);
    if (!r.ok) throw new Error(`advance ${from}: ${r.error}`);
  }
}

export async function payAndClear(w: World, orderId: string, tableIdx = 0) {
  await advanceTo(w, orderId, "PAID");
  await signInAs(w.staff.waiter.id);
  return clearTable(w.tables[tableIdx].id);
}

export const statusOf = async (orderId: string) => (await db.order.findUniqueOrThrow({ where: { id: orderId } })).status;
