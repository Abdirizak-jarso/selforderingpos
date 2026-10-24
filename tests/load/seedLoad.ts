/** Seeds the *_test DB with a busy night: 20 tables in every state + 5,000 historical closed orders. */
import { createHash } from "crypto";
import { db, resetDb, seedWorld } from "../helpers/db";

(async () => {
  await resetDb();
  const w = await seedWorld({ tables: 20 });
  // history: 5,000 paid+closed orders (3 lines each) spread over 90 days, plus reviews
  await db.$executeRawUnsafe(`
    INSERT INTO "Order" (id,"tableId",status,total,"paidAt","closedAt","createdAt","updatedAt")
    SELECT 'hist'||g, (SELECT id FROM "Table" ORDER BY number LIMIT 1 OFFSET (g % 20)), 'PAID', 1350,
           now() - (g||' minutes')::interval * 25, now() - (g||' minutes')::interval * 25,
           now() - (g||' minutes')::interval * 26, now() - (g||' minutes')::interval * 25
    FROM generate_series(1,5000) g`);
  await db.$executeRawUnsafe(`
    INSERT INTO "OrderItem" (id,"orderId","menuItemId",name,"unitPrice",quantity,"selectedOptions")
    SELECT 'hi'||g||'_'||k, 'hist'||g, NULL, 'Vanilla Milk Tea', 450, 1, '{}'::jsonb
    FROM generate_series(1,5000) g, generate_series(1,3) k`);
  // live state: tables 1-16 seated; orders in every status; a few calls
  const statuses = ["PLACED", "PREPARING", "READY", "SERVED", "AWAITING_PAYMENT", "PAID"] as const;
  for (let i = 0; i < 16; i++) {
    await db.table.update({ where: { id: w.tables[i].id }, data: { status: "CLAIMED", seatingId: `load-${i}`, claimedById: w.staff.waiter.id, claimedAt: new Date() } });
    // the table's phone: an approved device whose secret the load script sends as a cookie
    await db.seatDevice.create({
      data: { tableId: w.tables[i].id, seatingId: `load-${i}`, approved: true, tokenHash: createHash("sha256").update(`loadtoken${i}`).digest("hex") },
    });
    if (i < 12) {
      await db.order.create({
        data: { tableId: w.tables[i].id, seatingId: `load-${i}`, total: 900, status: statuses[i % 6], items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 2, selectedOptions: { "Sugar level": "50%" } }] } },
      });
    }
  }
  await db.waiterCall.create({ data: { tableId: w.tables[3].id } });
  await db.$executeRawUnsafe(`ANALYZE`);
  console.log(JSON.stringify({ deviceTokens: w.tables.map((_, i) => `loadtoken${i}`), tokens: w.tables.map((t) => t.qrToken), waiter: w.staff.waiter.id, kitchen: w.staff.kitchen.id, admin: w.staff.admin.id }));
  await db.$disconnect();
})();
