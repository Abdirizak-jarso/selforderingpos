import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { pickRecommendations } from "@/lib/recommend";
import { getTableWithMenu } from "@/lib/public";
import { setCategoryRecommend } from "@/app/staff/admin/actions";

const item = (id: string, price: number, available = true) => ({ id, price, available });

describe("pickRecommendations: the most expensive dishes that can be ordered", () => {
  it("takes the three priciest available items from categories that are switched on", () => {
    const menu = [
      { recommend: true, items: [item("a", 900), item("b", 350), item("c", 1500)] },
      { recommend: false, items: [item("coffee", 5000)] }, // not food: never recommended, however dear
      { recommend: true, items: [item("d", 2000, false), item("e", 1100), item("f", 790)] }, // d is sold out
    ];
    expect(pickRecommendations(menu).map((i) => i.id)).toEqual(["c", "e", "a"]);
    expect(pickRecommendations(menu, 5).map((i) => i.id)).toEqual(["c", "e", "a", "f", "b"]);
  });

  it("breaks ties by menu order, ignores free items, and handles nothing to recommend", () => {
    const menu = [{ recommend: true, items: [item("x", 500), item("y", 500), item("free", 0), item("z", 500)] }];
    expect(pickRecommendations(menu).map((i) => i.id)).toEqual(["x", "y", "z"]);
    expect(pickRecommendations([])).toEqual([]);
    expect(pickRecommendations([{ recommend: false, items: [item("a", 100)] }])).toEqual([]);
    expect(pickRecommendations([{ recommend: true, items: [item("a", 100)] }])).toHaveLength(1);
  });
});

describe("recommendations on the guest menu and in admin", () => {
  let w: World;
  beforeEach(async () => {
    await resetDb();
    w = await seedWorld();
  });

  const picks = async () => {
    const data = (await getTableWithMenu(w.tables[0].qrToken))!;
    return pickRecommendations(data.menu).map((i) => i.name);
  };

  it("the guest menu carries each category's flag; sold-out items are never recommended", async () => {
    const data = (await getTableWithMenu(w.tables[0].qrToken))!;
    expect(data.menu.every((c) => c.recommend === true)).toBe(true);
    expect(await picks()).toEqual(["Classic Matcha", "Vanilla Milk Tea", "Espresso"]); // "Sold Out Shake" (500) is unavailable
    // an item that runs out of stock drops out too
    const matcha = w.menu.matcha;
    await db.menuItem.update({ where: { id: matcha.id }, data: { trackStock: true } });
    await db.stockLevel.create({ data: { menuItemId: matcha.id, variant: "", qty: 0 } });
    expect(await picks()).toEqual(["Vanilla Milk Tea", "Espresso"]);
  });

  it("an admin switches a category out of (and back into) the recommendations; waiters cannot", async () => {
    const cat = await db.menuCategory.findFirstOrThrow();
    await signInAs(w.staff.waiter.id);
    expect((await setCategoryRecommend(cat.id, false))?.ok).toBe(false);
    expect((await db.menuCategory.findUniqueOrThrow({ where: { id: cat.id } })).recommend).toBe(true);
    await signInAs(w.staff.admin.id);
    expect((await setCategoryRecommend(cat.id, false))?.ok).toBe(true);
    expect(await picks()).toEqual([]);
    expect((await setCategoryRecommend(cat.id, true))?.ok).toBe(true);
    expect((await picks()).length).toBe(3);
    expect((await setCategoryRecommend("not-a-category", false))?.ok).toBe(false);
  });
});
