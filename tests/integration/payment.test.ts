import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { advanceTo, orderAt, seat } from "../helpers/flow";
import { getPublicState } from "@/lib/public";
import { readDeviceToken } from "@/lib/seating";
import { paymentLines } from "@/lib/payment";
import * as admin from "@/app/staff/admin/actions";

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
const settings = (over: Record<string, string> = {}) =>
  fd({ name: "Riverside Coffee", themePrimary: "#4B2E83", themeAccent: "#F4B6C8", logoUrl: "/riversidecoffee-logo.svg", wallpaperUrl: "", wifiName: "", wifiPassword: "", tillNumber: "", paybillNumber: "630640", paybillAccount: "112300", ...over });

describe("payment details: which lines are shown", () => {
  it("a Paybill shows Paybill and Account; a till alone shows the till; the Paybill wins when both are set", () => {
    expect(paymentLines({ paybill: "630640", account: "112300", till: null })).toEqual([
      { key: "paybill", label: "Paybill", value: "630640" },
      { key: "account", label: "Account", value: "112300" },
    ]);
    expect(paymentLines({ paybill: "630640", account: null, till: null })).toEqual([{ key: "paybill", label: "Paybill", value: "630640" }]);
    expect(paymentLines({ paybill: null, account: null, till: "123456" })).toEqual([{ key: "till", label: "Till", value: "123456" }]);
    expect(paymentLines({ paybill: "630640", account: "112300", till: "123456" }).map((l) => l.key)).toEqual(["paybill", "account"]);
    expect(paymentLines({ paybill: null, account: "112300", till: null }), "an account number alone is meaningless").toEqual([]);
    expect(paymentLines({ paybill: null, account: null, till: null })).toEqual([]);
  });
});

describe("payment details: admin settings", () => {
  it("accepts the real Paybill and Account, and stores them", async () => {
    await signInAs(w.staff.admin.id);
    expect((await admin.updateRestaurant(null, settings()))?.ok).toBe(true);
    const r = await db.restaurant.findFirstOrThrow();
    expect([r.paybillNumber, r.paybillAccount]).toEqual(["630640", "112300"]);
  });

  it("rejects a malformed Paybill or Account", async () => {
    await signInAs(w.staff.admin.id);
    for (const bad of ["123", "12345678", "63064a", "630 640", "'; DROP TABLE"]) {
      expect((await admin.updateRestaurant(null, settings({ paybillNumber: bad })))?.ok, `paybill ${bad}`).toBe(false);
    }
    for (const bad of ["1123;DROP", "x".repeat(21), "<b>1</b>"]) {
      expect((await admin.updateRestaurant(null, settings({ paybillAccount: bad })))?.ok, `account ${bad}`).toBe(false);
    }
    expect((await admin.updateRestaurant(null, settings({ paybillAccount: "Riverside Coffee-01 B" })))?.ok).toBe(true); // letters, digits, space, dash are fine
  });

  it("an account number without a Paybill is dropped, and a Paybill needs no account", async () => {
    await signInAs(w.staff.admin.id);
    await admin.updateRestaurant(null, settings({ paybillNumber: "", paybillAccount: "112300" }));
    let r = await db.restaurant.findFirstOrThrow();
    expect([r.paybillNumber, r.paybillAccount]).toEqual([null, null]);
    await admin.updateRestaurant(null, settings({ paybillAccount: "" }));
    r = await db.restaurant.findFirstOrThrow();
    expect([r.paybillNumber, r.paybillAccount]).toEqual(["630640", null]);
  });

  it("only an admin can change them", async () => {
    await signInAs(w.staff.waiter.id);
    let threw = false;
    let ok: boolean | undefined;
    try {
      ok = (await admin.updateRestaurant(null, settings({ paybillNumber: "999999" })))?.ok;
    } catch {
      threw = true;
    }
    expect(threw || ok === false).toBe(true);
    expect((await db.restaurant.findFirstOrThrow()).paybillNumber).toBe("630640");
  });
});

describe("payment details: what the customer's phone gets while paying", () => {
  it("Paybill and Account are sent only while the order is awaiting payment, and follow admin changes", async () => {
    await seat(w);
    const id = await orderAs();
    const phone = () => getPublicState(w.tables[0].qrToken, readDeviceToken(w.tables[0].qrToken));
    expect((await phone())?.payment, "payment details sent before the guest is asked to pay").toBeNull();
    await advanceTo(w, id, "AWAITING_PAYMENT");
    expect((await phone())?.payment).toEqual({ paybill: "630640", account: "112300", till: null });
    await db.restaurant.updateMany({ data: { paybillNumber: "777888", paybillAccount: "42" } });
    expect((await phone())?.payment).toEqual({ paybill: "777888", account: "42", till: null });
  });
});

const orderAs = () => orderAt(w);
