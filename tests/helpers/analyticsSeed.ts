import { db, type World } from "./db";

/** Small deterministic random numbers, so a failing run can be reproduced. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const OFFSET = 3 * 3600_000;
const DAY = 86400_000;

/**
 * About `days` days of realistic trading ending now: lunch and evening rushes, busier weekends, a spread of drinks across
 * several categories, some unpaid / cancelled orders, and reviews. Inserted in bulk (fast), consistent like the real app
 * (every order's total is the sum of its lines). Returns what it created.
 */
export async function seedAnalyticsData(w: World, opts: { days?: number; seed?: number } = {}) {
  const days = opts.days ?? 45;
  const rand = rng(opts.seed ?? 7);
  const now = Date.now();
  const todayStart = Math.floor((now + OFFSET) / DAY) * DAY - OFFSET; // Nairobi midnight today

  // a menu with several categories (the world already has "Drinks")
  const cats = ["Milk Tea", "Matcha", "Mojito", "Milkshakes", "Hot Coffee", "Smoothies", "Karak"];
  const menu: { id: string; name: string; price: number }[] = [
    { id: w.menu.milkTea.id, name: w.menu.milkTea.name, price: 450 },
    { id: w.menu.matcha.id, name: w.menu.matcha.name, price: 500 },
    { id: w.menu.espresso.id, name: w.menu.espresso.name, price: 250 },
  ];
  for (const [ci, name] of cats.entries()) {
    const cat = await db.menuCategory.create({ data: { restaurantId: w.restaurant.id, name, sortOrder: 10 + ci } });
    for (const [ii, item] of [[`${name} Classic`, 350 + ci * 50], [`${name} Special`, 450 + ci * 50], [`${name} Royal`, 600]].entries()) {
      const mi = await db.menuItem.create({ data: { categoryId: cat.id, name: item[0] as string, price: item[1] as number, sortOrder: ii } });
      menu.push({ id: mi.id, name: mi.name, price: mi.price });
    }
  }
  // popularity: earlier items sell more
  const pick = () => menu[Math.min(menu.length - 1, Math.floor(Math.pow(rand(), 1.7) * menu.length))];
  const hourWeights = [0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 7, 11, 13, 9, 6, 5, 8, 11, 12, 9, 5, 2, 1, 0];
  const pickHour = () => {
    const total = hourWeights.reduce((a, b) => a + b, 0);
    let r = rand() * total;
    for (let h = 0; h < 24; h++) if ((r -= hourWeights[h]) < 0) return h;
    return 12;
  };

  const orders: { id: string; tableId: string; status: "PAID" | "CANCELLED" | "SERVED"; total: number; createdAt: Date; paidAt: Date | null; closedAt: Date | null; seatingId: string }[] = [];
  const lines: { id: string; orderId: string; menuItemId: string; name: string; unitPrice: number; quantity: number; selectedOptions: object }[] = [];
  let n = 0;
  for (let d = days - 1; d >= 0; d--) {
    const dayStart = todayStart - d * DAY;
    const weekday = new Date(dayStart + OFFSET).getUTCDay(); // 0 Sun .. 6 Sat
    const count = Math.round((weekday === 0 || weekday === 6 ? 17 : 10) * (0.7 + rand() * 0.7));
    for (let k = 0; k < count; k++) {
      const createdAt = new Date(dayStart + pickHour() * 3600_000 + Math.floor(rand() * 3600) * 1000);
      if (createdAt.getTime() > now - 3600_000) continue; // nothing in the future
      const roll = rand();
      const status = roll < 0.05 ? "CANCELLED" : roll < 0.08 ? "SERVED" : "PAID";
      const paidAt = status === "PAID" ? new Date(createdAt.getTime() + (8 + Math.floor(rand() * 35)) * 60_000) : null;
      const id = `an${String(n++).padStart(5, "0")}`;
      let total = 0;
      const lineCount = 1 + Math.floor(rand() * 3);
      for (let l = 0; l < lineCount; l++) {
        const item = pick();
        const quantity = 1 + Math.floor(rand() * 3);
        total += item.price * quantity;
        lines.push({ id: `${id}l${l}`, orderId: id, menuItemId: item.id, name: item.name, unitPrice: item.price, quantity, selectedOptions: {} });
      }
      const closedAt = status === "SERVED" ? null : new Date((paidAt ?? createdAt).getTime() + 60_000);
      orders.push({ id, tableId: w.tables[Math.floor(Math.pow(rand(), 1.4) * Math.min(12, w.tables.length))].id, status, total, createdAt, paidAt, closedAt, seatingId: `an-${id}` });
    }
  }
  await db.order.createMany({ data: orders.map((o) => ({ ...o, updatedAt: o.paidAt ?? o.createdAt })) });
  await db.orderItem.createMany({ data: lines });

  const paid = orders.filter((o) => o.status === "PAID");
  const reviews = paid.filter(() => rand() < 0.3).map((o) => {
    const r = rand();
    return { orderId: o.id, stars: r < 0.55 ? 5 : r < 0.82 ? 4 : r < 0.92 ? 3 : r < 0.97 ? 2 : 1, createdAt: new Date(o.paidAt!.getTime() + 600_000) };
  });
  await db.review.createMany({ data: reviews });
  return { orders: orders.length, paid: paid.length, lines: lines.length, reviews: reviews.length };
}
