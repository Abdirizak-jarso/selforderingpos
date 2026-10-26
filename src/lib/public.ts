import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { prisma } from "./db";
import { findDevice, REVIEW_WINDOW_MS } from "./seating";
import { leftNotice } from "./stock";
import type { PaymentInfo } from "./payment";
import { menuDescription } from "./menuDescriptions";
import { menuImageUrl } from "../../prisma/menu-images";
import type { OrderStatus, TableStatus } from "@prisma/client";

export type PublicOrderItem = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  selectedOptions: Record<string, string>;
  notes: string | null;
};

export type PublicOrder = {
  id: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  paymentClaimed: boolean;
  reviewed: boolean;
  /** The M-Pesa name the guest typed under the Paybill, if any. */
  mpesaName: string | null;
  items: PublicOrderItem[];
};

export type PublicState = {
  table: { number: number; status: TableStatus };
  /** none: this phone hasn't joined · pending: waiting for a waiter to approve it · approved: may order/pay/review */
  access: "none" | "pending" | "approved";
  /** The newest order of this seating (null when nothing has been ordered yet). */
  order: PublicOrder | null;
  /** Every order of this seating that is still open (or paid recently), newest first. Phones at one table share them. */
  orders: PublicOrder[];
  /** Only filled in while the customer is paying, so a Paybill or till changed by admin reaches phones that are already open. */
  payment: PaymentInfo | null;
};

/**
 * What a customer's phone should show for a table. The table number and open/taken status are
 * public (they're on the QR sticker); the order is only returned to an approved phone of the
 * table's seating — or, after "Clear table", to that same phone for the review window.
 * `deviceToken` is the secret from the phone's cookie.
 *
 * This runs for every phone every few seconds, and on a hosted database each query is a network
 * round trip, so the queries are grouped: table, then device, then order + items + review.
 */
export async function getPublicState(qrToken: string, deviceToken?: string | null): Promise<PublicState | null> {
  // Everything that can be asked at once is asked at once: the table, the phone's device, and (as soon as the device is
  // known) its orders. The device's own tableId/seatingId are what the order query uses, and the result is thrown away
  // below if that device turns out to belong to another table. Two round trips at most, instead of three in a row.
  const tableP = prisma.table.findUnique({ where: { qrToken } });
  const deviceP = findDevice(deviceToken ?? null);
  const ordersP = deviceP.then(async (d) => {
    if (!d?.approved) return null;
    const ofThisPhone = {
      tableId: d.tableId,
      seatingId: d.seatingId,
      OR: [{ closedAt: null }, { status: "PAID" as const, paidAt: { gte: new Date(Date.now() - REVIEW_WINDOW_MS) } }],
    };
    // Items and review come back in the same query as the order.
    return prisma.order.findMany({
      where: ofThisPhone,
      orderBy: { createdAt: "desc" },
      take: 20,
      relationLoadStrategy: "join",
      include: { items: { orderBy: { id: "asc" } }, review: { select: { id: true } } },
    });
  });
  const [table, found, rows] = await Promise.all([tableP, deviceP, ordersP]);
  if (!table || table.isCounter) return null;

  const device = found && found.tableId === table.id ? found : null;
  const live = !!device && device.seatingId === table.seatingId && table.status === "CLAIMED";
  const access: PublicState["access"] = live ? (device!.approved ? "approved" : "pending") : "none";

  let orders: PublicOrder[] = [];
  if (device?.approved && rows) {
    orders = rows.map((o) => ({
      id: o.id,
      status: o.status,
      total: o.total,
      createdAt: o.createdAt.toISOString(),
      paymentClaimed: !!o.paymentClaimedAt,
      reviewed: !!o.review,
      mpesaName: o.mpesaName,
      items: o.items.map((i) => ({
        id: i.id,
        name: i.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        selectedOptions: (i.selectedOptions ?? {}) as Record<string, string>,
        notes: i.notes,
      })),
    }));
  }
  const order: PublicOrder | null = orders[0] ?? null;

  // Payment details only matter on the payment screen; look them up then so every other poll skips the query.
  // (Read live, so a Paybill or till changed by admin reaches phones that are already open.)
  let payment: PaymentInfo | null = null;
  if (order?.status === "AWAITING_PAYMENT") {
    const r = await prisma.restaurant.findFirst({
      where: { branches: { some: { id: table.branchId } } },
      select: { paybillNumber: true, paybillAccount: true, tillNumber: true },
    });
    payment = r ? { paybill: r.paybillNumber, account: r.paybillAccount, till: r.tillNumber } : null;
  }

  return {
    table: { number: table.number, status: table.status },
    access,
    payment,
    order,
    orders,
  };
}

/** `breakdown[i]` is how many guests gave i+1 stars. */
export type GuestReviews = { average: number; count: number; breakdown: number[]; notes: { id: string; stars: number; note: string }[] };

/** What guests have said: the average of every rating, plus the written notes the admin chose to publish. */
export async function getGuestReviews(restaurantId: string): Promise<GuestReviews> {
  const where = { order: { table: { branch: { restaurantId } } } };
  const [agg, byStars, notes] = await Promise.all([
    prisma.review.aggregate({ where, _avg: { stars: true }, _count: true }),
    prisma.review.groupBy({ by: ["stars"], where, _count: true }),
    prisma.review.findMany({
      where: { ...where, notePublished: true, note: { not: null } },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: { id: true, stars: true, note: true },
    }),
  ]);
  return {
    average: agg._avg.stars ?? 0,
    count: agg._count,
    breakdown: [1, 2, 3, 4, 5].map((n) => byStars.find((g) => g.stars === n)?._count ?? 0),
    notes: notes.flatMap((n) => (n.note ? [{ id: n.id, stars: n.stars, note: n.note }] : [])),
  };
}

type Counted = { trackStock: boolean; stockOption: string | null; stock: { variant: string; qty: number; lowAt: number }[] };
/** Counted, with at least one count set up, and every count at zero or below. */
const soldOut = (i: Counted) => i.trackStock && i.stock.length > 0 && i.stock.every((l) => l.qty <= 0);
const leftOf = (i: Counted): number | null => {
  if (!i.trackStock || i.stockOption) return null;
  const l = i.stock.find((x) => x.variant === "");
  return l && l.qty > 0 && l.qty <= leftNotice(l.lowAt) ? l.qty : null;
};

async function loadTableWithMenu(qrToken: string) {
  const table = await prisma.table.findUnique({
    where: { qrToken },
    include: {
      branch: {
        include: {
          restaurant: {
            include: {
              categories: {
                orderBy: { sortOrder: "asc" },
                include: {
                  items: {
                    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
                    include: { options: { orderBy: { sortOrder: "asc" } }, stock: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!table || table.isCounter) return null;
  const { categories, ...restaurant } = table.branch.restaurant;
  const reviews = await getGuestReviews(restaurant.id);
  return {
    reviews,
    restaurant: {
      name: restaurant.name,
      themePrimary: restaurant.themePrimary,
      themeAccent: restaurant.themeAccent,
      logoUrl: restaurant.logoUrl,
      wallpaperUrl: restaurant.wallpaperUrl,
      tillNumber: restaurant.tillNumber,
      paybillNumber: restaurant.paybillNumber,
      paybillAccount: restaurant.paybillAccount,
      paybillAccountName: restaurant.paybillAccountName,
    },
    menu: categories
      .filter((c) => c.items.length > 0)
      .map((c) => ({
        id: c.id,
        name: c.name,
        recommend: c.recommend,
        items: c.items.map((i) => ({
          id: i.id,
          name: i.name,
          price: i.price,
          // A drink without its own text or photo falls back to the house copy and picture, so a database that was
          // never back-filled (db:descriptions / db:images) still shows them. Admin edits always win.
          description: i.description?.trim() || menuDescription(c.name, i.name) || null,
          imageUrl: i.imageUrl || menuImageUrl(c.name, i.name) || null,
          // A counted item with nothing left is sold out until it is restocked; the admin's own switch still wins.
          available: i.available && !soldOut(i),
          // "Only N left" for a single-count item running low, and the flavours/choices that have run out for a per-choice one.
          left: leftOf(i),
          outChoices: i.trackStock && i.stockOption ? i.stock.filter((l) => l.variant && l.qty <= 0).map((l) => l.variant) : [],
          stockOption: i.trackStock ? i.stockOption : null,
          options: i.options.map((o) => ({ id: o.id, name: o.name, choices: o.choices })),
        })),
      })),
  };
}

/** Cache tag for the guest menu + reviews; admin edits call `revalidateTag(MENU_TAG)` so changes show at once. */
export const MENU_TAG = "guest-menu";

const cachedTableWithMenu = (qrToken: string) =>
  unstable_cache(() => loadTableWithMenu(qrToken), ["table-with-menu", qrToken], { tags: [MENU_TAG], revalidate: 60 })();

/**
 * The menu is the same for every guest and rarely changes, but it costs ~8 database round trips, so it is cached
 * across requests (60s, or until an admin edits something) and, via `cache`, shared between the page and its metadata.
 */
export const getTableWithMenu = cache(cachedTableWithMenu);

export type PublicRestaurant = NonNullable<Awaited<ReturnType<typeof getTableWithMenu>>>["restaurant"];
export type PublicMenu = NonNullable<Awaited<ReturnType<typeof getTableWithMenu>>>["menu"];
export type PublicMenuItem = PublicMenu[number]["items"][number];
