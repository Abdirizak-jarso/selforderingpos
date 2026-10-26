import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { choiceSurcharge, defaultChoice } from "./format";

export type CartLine = {
  menuItemId: string;
  quantity: number;
  selectedOptions: Record<string, string>;
  notes?: string;
};

export const MAX_QTY = 20;
export const MAX_LINES = 50;

/** Shape check on a cart that came from a browser. Returns a message for the guest/waiter, or null when it looks sane. */
export function cartError(cart: unknown): string | null {
  if (!Array.isArray(cart) || cart.length === 0) return "Your order is empty.";
  if (cart.length > MAX_LINES) return "That's a lot of lines — please ask a waiter.";
  if (cart.some((l) => !l || typeof l !== "object" || typeof l.menuItemId !== "string")) {
    return "Something is wrong with your order — please refresh and try again.";
  }
  return null;
}

type Built = { ok: true; lines: Prisma.OrderItemCreateManyOrderInput[]; total: number } | { ok: false; error: string };

/**
 * Turn a cart into priced order lines, using the menu as it is now (never the prices the browser sent).
 * Only items of this branch's restaurant that are still available are accepted; options the item doesn't have are dropped
 * and missing ones take their default. Shared by the guest's phone and the waiter's "New order" screen.
 */
export async function buildOrderLines(branchId: string, cart: CartLine[]): Promise<Built> {
  const ids = Array.from(new Set(cart.map((l) => l.menuItemId)));
  const items = await prisma.menuItem.findMany({
    where: { id: { in: ids }, category: { restaurant: { branches: { some: { id: branchId } } } } },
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
    lines.push({ menuItemId: item.id, name: item.name, unitPrice, quantity, selectedOptions: selected, notes: notes || null });
  }
  if (unavailable.length) {
    return { ok: false, error: `Sorry, ${unavailable.join(", ")} ${unavailable.length > 1 ? "are" : "is"} no longer available.` };
  }
  return { ok: true, lines, total: lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0) };
}
