import "server-only";
import type { Prisma, StockReason } from "@prisma/client";

/**
 * Inventory for items that are counted by the piece (croissants, donuts, bottled water…). An item is either untracked
 * (made to order: nothing here applies) or has one count, or one count per choice of an option such as "Flavor".
 *
 * Every change goes through a transaction and is written to StockMovement, so the count and its history never disagree.
 * Selling is one atomic "subtract if enough is left" statement, so two people ordering the last item at once can't both get it.
 */

type Tx = Prisma.TransactionClient;

/** A guest sees "Only N left" at or below this many (or the item's own low-stock number, if set). */
export const DEFAULT_LEFT_NOTICE = 3;
export const leftNotice = (lowAt: number) => (lowAt > 0 ? lowAt : DEFAULT_LEFT_NOTICE);

/** Not enough of something is left. The message names the item and says how many remain. */
export class StockError extends Error {}

const label = (name: string, variant: string) => (variant ? `${name} (${variant})` : name);
const sep = "\u0000";

export type StockLine = { menuItemId?: string | null; quantity: number; selectedOptions?: unknown };

type LevelRow = { qty: number; lowAt: number };

/**
 * Take the ordered quantities off the counts, inside the order's transaction. Throws StockError if a counted item
 * doesn't have enough, which rolls the whole order back. `allowOversell` lets a waiter sell past zero when the shelf
 * is fuller than the screen says (the count goes negative and the movement is noted, so the admin sees it).
 * Returns true when a count changed enough to matter on the guest menu (it ran low or out), so the cache can be refreshed.
 */
export async function takeStock(tx: Tx, lines: StockLine[], orderId: string, opts: { staffName?: string | null; allowOversell?: boolean } = {}): Promise<boolean> {
  const ids = Array.from(new Set(lines.flatMap((l) => (l.menuItemId ? [l.menuItemId] : []))));
  const items = await tx.menuItem.findMany({ where: { id: { in: ids }, trackStock: true }, select: { id: true, name: true, stockOption: true } });
  if (items.length === 0) return false;
  const byId = new Map(items.map((i) => [i.id, i]));

  const wanted = new Map<string, { item: (typeof items)[number]; variant: string; qty: number }>();
  for (const l of lines) {
    const item = l.menuItemId ? byId.get(l.menuItemId) : undefined;
    if (!item) continue;
    const chosen = item.stockOption ? (l.selectedOptions as Record<string, string> | null)?.[item.stockOption] : "";
    const variant = chosen ?? "";
    const key = item.id + sep + variant;
    const prev = wanted.get(key);
    wanted.set(key, { item, variant, qty: (prev?.qty ?? 0) + l.quantity });
  }

  let matters = false;
  // A fixed order, so two orders touching the same items can't wait on each other.
  for (const key of Array.from(wanted.keys()).sort()) {
    const { item, variant, qty } = wanted.get(key)!;
    const allow = !!opts.allowOversell;
    const [row] = await tx.$queryRaw<LevelRow[]>`
      UPDATE "StockLevel" SET qty = qty - ${qty}
      WHERE "menuItemId" = ${item.id} AND variant = ${variant} AND (qty >= ${qty} OR ${allow})
      RETURNING qty, "lowAt"`;
    if (!row) {
      const level = await tx.stockLevel.findUnique({ where: { menuItemId_variant: { menuItemId: item.id, variant } } });
      if (!level) continue; // this choice isn't counted
      const name = label(item.name, variant);
      throw new StockError(level.qty <= 0 ? `${name} is sold out.` : `Only ${level.qty} ${name} left.`);
    }
    await tx.stockMovement.create({
      data: {
        menuItemId: item.id,
        itemName: item.name,
        variant,
        delta: -qty,
        qtyAfter: row.qty,
        reason: "SALE",
        orderId,
        staffName: opts.staffName ?? null,
        note: row.qty < 0 ? "Sold past zero" : null,
      },
    });
    if (row.qty <= leftNotice(row.lowAt)) matters = true;
  }
  return matters;
}

/**
 * Put back whatever an order took (a void before the items were used). It works from the movement history, so it
 * gives back exactly what was taken, and calling it twice for the same order does nothing the second time.
 */
export async function returnStock(tx: Tx, orderId: string, staffName: string | null): Promise<boolean> {
  const moves = await tx.stockMovement.findMany({ where: { orderId, menuItemId: { not: null } } });
  const net = new Map<string, { menuItemId: string; itemName: string; variant: string; delta: number }>();
  for (const m of moves) {
    const key = m.menuItemId + sep + m.variant;
    const cur = net.get(key) ?? { menuItemId: m.menuItemId!, itemName: m.itemName, variant: m.variant, delta: 0 };
    cur.delta += m.delta;
    net.set(key, cur);
  }
  let matters = false;
  for (const key of Array.from(net.keys()).sort()) {
    const n = net.get(key)!;
    if (n.delta >= 0) continue; // nothing outstanding for this item
    const back = -n.delta;
    const [row] = await tx.$queryRaw<LevelRow[]>`
      UPDATE "StockLevel" SET qty = qty + ${back}
      WHERE "menuItemId" = ${n.menuItemId} AND variant = ${n.variant}
      RETURNING qty, "lowAt"`;
    if (!row) continue; // no longer counted
    await tx.stockMovement.create({
      data: { menuItemId: n.menuItemId, itemName: n.itemName, variant: n.variant, delta: back, qtyAfter: row.qty, reason: "RETURN", orderId, staffName },
    });
    if (row.qty - back <= leftNotice(row.lowAt)) matters = true;
  }
  return matters;
}

export type StockChange = {
  mode: "restock" | "waste" | "count";
  qty: number;
  note?: string | null;
  staffName: string | null;
  /** A delivery only: what one cost (whole KES) and who supplied it. */
  unitCost?: number | null;
  supplier?: string | null;
};

/** The count has hit the level where it should be reordered (low, or out). */
export const isLowLevel = (l: { qty: number; lowAt: number }) => l.qty <= 0 || l.qty <= l.lowAt;

/**
 * How many to order to get back up to the "order up to" number, for a level that is low.
 * Null when it isn't low, or when no "order up to" number is set (the page then asks for one).
 */
export function reorderQty(l: { qty: number; lowAt: number; targetQty: number }): number | null {
  if (!isLowLevel(l) || l.targetQty <= 0) return null;
  const need = l.targetQty - Math.max(l.qty, 0);
  return need > 0 ? need : null;
}

/** Average cost after a delivery: what is on hand (never below zero) at the old cost, plus the new units at the new cost. */
export function averageCost(haveQty: number, haveCost: number | null, addQty: number, addCost: number): number {
  const have = Math.max(haveQty, 0);
  if (haveCost == null || have === 0) return addCost;
  return Math.round((have * haveCost + addQty * addCost) / (have + addQty));
}

const REASON: Record<StockChange["mode"], StockReason> = { restock: "RESTOCK", waste: "WASTE", count: "COUNT" };

/** Restock, record waste, or correct the count to what was counted on the shelf. Returns the new count. */
export async function changeStock(tx: Tx, levelId: string, change: StockChange): Promise<number> {
  const [locked] = await tx.$queryRaw<{ qty: number }[]>`SELECT qty FROM "StockLevel" WHERE id = ${levelId} FOR UPDATE`;
  if (!locked) throw new StockError("That item is no longer counted.");
  const level = await tx.stockLevel.findUniqueOrThrow({ where: { id: levelId }, include: { menuItem: { select: { id: true, name: true } } } });
  const next = change.mode === "restock" ? locked.qty + change.qty : change.mode === "waste" ? locked.qty - change.qty : change.qty;
  const delivery = change.mode === "restock" && change.unitCost != null;
  await tx.stockLevel.update({
    where: { id: levelId },
    data: { qty: next, ...(delivery ? { unitCost: averageCost(locked.qty, level.unitCost, change.qty, change.unitCost!) } : {}) },
  });
  await tx.stockMovement.create({
    data: {
      menuItemId: level.menuItem.id,
      itemName: level.menuItem.name,
      variant: level.variant,
      delta: next - locked.qty,
      qtyAfter: next,
      reason: REASON[change.mode],
      note: change.note?.trim().slice(0, 200) || null,
      supplier: change.mode === "restock" ? change.supplier?.trim().slice(0, 60) || null : null,
      unitCost: delivery ? change.unitCost! : null,
      staffName: change.staffName,
    },
  });
  return next;
}
