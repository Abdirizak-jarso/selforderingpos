import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, type World } from "../helpers/db";
import { getGuestReviews, getTableWithMenu } from "@/lib/public";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld({ tables: 3 });
});

async function paidOrder(table: number) {
  return db.order.create({ data: { tableId: w.tables[table].id, status: "PAID", total: 450, paidAt: new Date(), closedAt: new Date() } });
}

describe("guest reviews shown to customers", () => {
  it("no reviews yet: zero count, no notes", async () => {
    expect(await getGuestReviews(w.restaurant.id)).toEqual({ average: 0, count: 0, breakdown: [0, 0, 0, 0, 0], notes: [] });
  });

  it("averages every rating but only publishes notes the admin approved", async () => {
    const a = await paidOrder(0);
    const b = await paidOrder(1);
    const c = await paidOrder(2);
    await db.review.create({ data: { orderId: a.id, stars: 5, note: "Lovely tea", notePublished: true } });
    await db.review.create({ data: { orderId: b.id, stars: 3, note: "private grumble", notePublished: false } });
    await db.review.create({ data: { orderId: c.id, stars: 4, note: null, notePublished: true } });
    const r = await getGuestReviews(w.restaurant.id);
    expect(r.count).toBe(3);
    expect(r.average).toBeCloseTo(4);
    expect(r.notes).toEqual([{ id: expect.any(String), stars: 5, note: "Lovely tea" }]);
    expect(JSON.stringify(r)).not.toContain("private grumble");
  });

  it("is part of what the customer page loads", async () => {
    const a = await paidOrder(0);
    await db.review.create({ data: { orderId: a.id, stars: 5, note: "Great", notePublished: true } });
    const data = await getTableWithMenu(w.tables[0].qrToken);
    expect(data!.reviews.count).toBe(1);
    expect(data!.reviews.notes[0].note).toBe("Great");
  });
});
