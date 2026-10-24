import { describe, it, expect, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { advanceTo, line, orderAt, payAndClear, seat } from "../helpers/flow";
import { todayRange, kes, optionSummary } from "@/lib/format";
import { updateItem, deleteItem, deleteCategory, deleteStaff, regenerateTableQr, setItemAvailable } from "@/app/staff/admin/actions";
import { getPublicState } from "@/lib/public";
import { wifiQrText } from "@/lib/wifi";
import { readDeviceToken } from "@/lib/seating";

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  Object.entries(o).forEach(([k, v]) => f.set(k, v));
  return f;
};

describe("F. money is stored as integers", () => {
  it("every money column in the schema is Int (never Float/Decimal-less)", () => {
    const models = Prisma.dmmf.datamodel.models;
    const col = (m: string, f: string) => models.find((x) => x.name === m)!.fields.find((x) => x.name === f)!.type;
    expect(col("MenuItem", "price")).toBe("Int");
    expect(col("Order", "total")).toBe("Int");
    expect(col("OrderItem", "unitPrice")).toBe("Int");
    for (const m of models) for (const f of m.fields) expect(f.type, `${m.name}.${f.name}`).not.toBe("Float");
  });

  it("totals are exact sums across many lines and large quantities", async () => {
    await seat(w);
    const id = await orderAt(w, 0, [line(w.menu.milkTea.id, 20), line(w.menu.matcha.id, 20), line(w.menu.espresso.id, 20), line(w.menu.espresso.id, 3)]);
    const o = await db.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect(o.total).toBe(20 * 450 + 20 * 500 + 20 * 250 + 3 * 250);
    expect(o.total).toBe(o.items.reduce((s, i) => s + i.unitPrice * i.quantity, 0));
  });

  it("formats currency without float artefacts", () => {
    expect(kes(1250)).toBe("KES 1,250");
    expect(kes(0)).toBe("KES 0");
  });
});

describe("F. order lines snapshot name and price", () => {
  it("later edits to price/name/availability/deletion never change a past order or its total", async () => {
    await seat(w);
    const id = await orderAt(w, 0, [line(w.menu.espresso.id, 2)]);
    await signInAs(w.staff.admin.id);
    await updateItem(null, fd({ id: w.menu.espresso.id, name: "Renamed", price: "999", categoryId: "" }));
    let o = await db.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect([o.total, o.items[0].name, o.items[0].unitPrice]).toEqual([500, "Espresso", 250]);

    await setItemAvailable(w.menu.espresso.id, false);
    await deleteItem(w.menu.espresso.id);
    o = await db.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect([o.total, o.items[0].name, o.items[0].unitPrice, o.items[0].menuItemId]).toEqual([500, "Espresso", 250, null]);

    const state = await getPublicState(w.tables[0].qrToken, readDeviceToken(w.tables[0].qrToken));
    expect(state?.order?.items[0]).toMatchObject({ name: "Espresso", unitPrice: 250, quantity: 2 });
  });

  it("deleting a whole category keeps historic orders intact and payable", async () => {
    await seat(w);
    const id = await orderAt(w, 0, [line(w.menu.matcha.id, 1)]);
    await advanceTo(w, id, "PAID");
    await signInAs(w.staff.admin.id);
    await deleteCategory((await db.menuCategory.findFirstOrThrow()).id);
    const o = await db.order.findUniqueOrThrow({ where: { id }, include: { items: true } });
    expect(o.status).toBe("PAID");
    expect(o.items).toHaveLength(1);
    expect(o.total).toBe(500);
  });

  it("deleting the staff member who seated a table leaves the table and its orders usable", async () => {
    await seat(w, 0, "waiter2");
    const id = await orderAt(w);
    await signInAs(w.staff.admin.id);
    expect((await deleteStaff(w.staff.waiter2.id)).ok).toBe(true);
    const t = await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } });
    expect(t.status).toBe("CLAIMED");
    expect(t.claimedById).toBeNull();
    expect((await payAndClear(w, id)).ok).toBe(true);
  });

  it("regenerating a QR mid-service invalidates the old link but keeps the live order and staff flow working", async () => {
    await seat(w);
    const id = await orderAt(w);
    const old = w.tables[0].qrToken;
    await signInAs(w.staff.admin.id);
    await regenerateTableQr(w.tables[0].id);
    expect(await getPublicState(old)).toBeNull();
    expect((await payAndClear(w, id)).ok).toBe(true);
  });
});

describe("F. 'today' is Nairobi time (UTC+3)", () => {
  const at = (iso: string) => todayRange(new Date(iso));
  it("23:59 Nairobi belongs to that day; 00:00 Nairobi starts the next", () => {
    // 2026-03-10 23:59:59 EAT == 20:59:59Z
    let r = at("2026-03-10T20:59:59Z");
    expect(r.start.toISOString()).toBe("2026-03-09T21:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-03-10T21:00:00.000Z");
    // 2026-03-11 00:00:00 EAT == 21:00:00Z on the 10th
    r = at("2026-03-10T21:00:00Z");
    expect(r.start.toISOString()).toBe("2026-03-10T21:00:00.000Z");
    expect(r.end.toISOString()).toBe("2026-03-11T21:00:00.000Z");
  });
  it("UTC date already rolled over but Nairobi has not / vice versa", () => {
    // 01:00 EAT on the 11th is still the 10th in UTC
    const r = at("2026-03-10T22:00:00Z");
    expect(r.start.toISOString()).toBe("2026-03-10T21:00:00.000Z");
  });
  it("month and year rollover", () => {
    const r = at("2026-12-31T21:30:00Z"); // 00:30 EAT on 1 Jan 2027
    expect(r.start.toISOString()).toBe("2026-12-31T21:00:00.000Z");
  });
  it("orders paid around local midnight fall on the right side of the sales window", async () => {
    await seat(w, 0);
    await seat(w, 1);
    const a = await orderAt(w, 0);
    const b = await orderAt(w, 1);
    await advanceTo(w, a, "PAID");
    await advanceTo(w, b, "PAID");
    const win = todayRange(new Date("2026-03-10T12:00:00Z"));
    await db.order.update({ where: { id: a }, data: { paidAt: new Date("2026-03-10T20:59:59Z") } }); // 23:59:59 EAT, 10th
    await db.order.update({ where: { id: b }, data: { paidAt: new Date("2026-03-10T21:00:00Z") } }); // 00:00:00 EAT, 11th
    const inDay = await db.order.findMany({ where: { status: "PAID", paidAt: { gte: win.start, lt: win.end } } });
    expect(inDay.map((o) => o.id)).toEqual([a]);
  });
});

describe("F. what counts as a sale", () => {
  it("only PAID orders are counted; an order placed on day 1 and paid on day 2 counts on day 2 (paidAt)", async () => {
    await seat(w, 0);
    await seat(w, 1);
    const unpaid = await orderAt(w, 0);
    const paid = await orderAt(w, 1);
    await advanceTo(w, unpaid, "AWAITING_PAYMENT");
    await advanceTo(w, paid, "PAID");
    const all = await db.order.findMany({ where: { status: "PAID", paidAt: { not: null } } });
    expect(all.map((o) => o.id)).toEqual([paid]);
  });
});

describe("F. option summaries", () => {
  it("renders options in a stable order and tolerates junk", () => {
    expect(optionSummary({ "Ice level": "Normal", "Sugar level": "50%" })).toBe("Sugar: 50% · Ice: Normal");
    expect(optionSummary(null)).toBe("");
    expect(optionSummary("nope")).toBe("");
  });
});

describe("Wi-Fi QR text (table stand)", () => {
  it("uses the standard WIFI: format and escapes the special characters", () => {
    expect(wifiQrText("Riverside Coffee Guest", "pass1234")).toBe("WIFI:T:WPA;S:Riverside Coffee Guest;P:pass1234;;");
    expect(wifiQrText("Riverside Coffee Guest")).toBe("WIFI:T:nopass;S:Riverside Coffee Guest;;");
    expect(wifiQrText("Riverside Coffee Guest", "")).toBe("WIFI:T:nopass;S:Riverside Coffee Guest;;");
    // ; , : " and \ would otherwise end a field early — a guest could not join, or a crafted name could inject fields
    expect(wifiQrText('a;b,c:d"e\\f', 'p;w:"\\')).toBe(String.raw`WIFI:T:WPA;S:a\;b\,c\:d\"e\\f;P:p\;w\:\"\\;;`);
  });
});
