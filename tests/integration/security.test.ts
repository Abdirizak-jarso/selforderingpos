import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHmac } from "crypto";
import { existsSync } from "fs";
import { resolve } from "path";
import { db, resetDb, seedWorld, signInAs, PINS, type World } from "../helpers/db";
import { line, orderAt, seat, advanceTo } from "../helpers/flow";
import { jar, setHeader, resetHeaders } from "../helpers/session";
import { cookieOptions } from "../helpers/phones";
import { placeOrder, claimPayment, joinTable } from "@/app/order/[qrToken]/actions";
import { login, logout, claimTable, clearTable, advanceOrder } from "@/app/staff/actions";
import * as admin from "@/app/staff/admin/actions";
import { GET as waiterGET } from "@/app/api/staff/waiter/route";
import { GET as publicGET } from "@/app/api/public/table/[qrToken]/route";
import { getStaff } from "@/lib/auth";
import { hashPin } from "@/lib/pin";

let w: World;
let ipCounter = 0;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
  // The login throttle is an in-process map; give each test its own client address so tests can't lock each other out.
  setHeader("x-forwarded-for", `198.51.100.${++ipCounter}`);
});

const fd = (o: Record<string, string>) => {
  const f = new FormData();
  Object.entries(o).forEach(([k, v]) => f.set(k, v));
  return f;
};
/** Server actions signal denial either by returning {ok:false} or by throwing — both are "rejected". */
async function rejected(fn: () => Promise<unknown>) {
  try {
    const r = (await fn()) as { ok?: boolean } | undefined;
    return r?.ok === false;
  } catch {
    return true;
  }
}

describe("E. staff API routes", () => {
  it("reject anonymous callers", async () => {
    await signInAs(null);
    expect((await waiterGET()).status).toBe(401);
  });
  it("waiter route: kitchen rejected, waiter + admin allowed", async () => {
    await signInAs(w.staff.kitchen.id);
    expect((await waiterGET()).status).toBe(401);
    await signInAs(w.staff.waiter.id);
    expect((await waiterGET()).status).toBe(200);
  });
  it("the kitchen screen and its API are gone", () => {
    expect(existsSync(resolve(process.cwd(), "src/app/api/staff/kitchen"))).toBe(false);
    expect(existsSync(resolve(process.cwd(), "src/app/staff/kitchen"))).toBe(false);
  });
  it("waiter route shows new orders (PLACED) so the waiter can start them, never pins or other branches", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(w.staff.waiter.id);
    const body = await (await waiterGET()).json();
    expect(body.tables.find((t: { order?: { id: string; status: string } }) => t.order?.id === id)?.order.status).toBe("PLACED");
    expect(JSON.stringify(body)).not.toMatch(/"pin"|tokenHash|qrToken/);
  });
  it("public route never returns staff names, pins or other tables", async () => {
    await seat(w);
    await orderAt(w);
    const res = await publicGET(new Request("http://x/api/public/table/t"), { params: { qrToken: w.tables[0].qrToken } });
    const text = JSON.stringify(await res.json());
    expect(text).not.toMatch(/Amina|claimedBy|pin|qrToken|Brian/);
    const missing = await publicGET(new Request("http://x/"), { params: { qrToken: "nope" } });
    expect(missing.status).toBe(404);
  });
});

describe("E. staff server actions require the right role", () => {
  it("anonymous and customer callers are rejected everywhere", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(null);
    const t = w.tables[1].id;
    const attempts: [string, () => Promise<unknown>][] = [
      ["claimTable", () => claimTable(t)],
      ["clearTable", () => clearTable(w.tables[0].id)],
      ["advanceOrder", () => advanceOrder(id, "PLACED")],
      ["createCategory", () => admin.createCategory(null, fd({ name: "Hax" }))],
      ["renameCategory", () => admin.renameCategory(null, fd({ id: "x", name: "Hax" }))],
      ["moveCategory", () => admin.moveCategory("x", 1)],
      ["deleteCategory", () => admin.deleteCategory("x")],
      ["createItem", () => admin.createItem(null, fd({ categoryId: "x", name: "Hax", price: "1" }))],
      ["updateItem", () => admin.updateItem(null, fd({ id: w.menu.espresso.id, name: "Hax", price: "1" }))],
      ["setItemAvailable", () => admin.setItemAvailable(w.menu.espresso.id, false)],
      ["deleteItem", () => admin.deleteItem(w.menu.espresso.id)],
      ["createStaff", () => admin.createStaff(null, fd({ name: "Evil", pin: "5555", role: "ADMIN" }))],
      ["resetStaffPin", () => admin.resetStaffPin(null, fd({ id: w.staff.admin.id, pin: "5555" }))],
      ["deleteStaff", () => admin.deleteStaff(w.staff.waiter.id)],
      ["setNotePublished", () => admin.setNotePublished("x", true)],
      ["createTable", () => admin.createTable(null, fd({ number: "99" }))],
      ["regenerateTableQr", () => admin.regenerateTableQr(t)],
      ["updateRestaurant", () => admin.updateRestaurant(null, fd({ name: "Hax", themePrimary: "#000000", themeAccent: "#ffffff", tillNumber: "1" }))],
    ];
    for (const [name, fn] of attempts) expect(await rejected(fn), `${name} accepted an anonymous caller`).toBe(true);
    expect((await db.table.findUniqueOrThrow({ where: { id: t } })).status).toBe("AVAILABLE");
    expect(await db.staff.count()).toBe(4);
    expect((await db.menuItem.findUnique({ where: { id: w.menu.espresso.id } }))?.available).toBe(true);
    expect((await db.restaurant.findFirstOrThrow()).name).toBe("Riverside Coffee");
  });

  it("waiter and kitchen cannot use admin actions", async () => {
    for (const who of ["waiter", "kitchen"] as const) {
      await signInAs(w.staff[who].id);
      expect(await rejected(() => admin.createStaff(null, fd({ name: "Evil", pin: "5555", role: "ADMIN" })))).toBe(true);
      expect(await rejected(() => admin.deleteItem(w.menu.espresso.id))).toBe(true);
      expect(await rejected(() => admin.updateRestaurant(null, fd({ name: "Hax", themePrimary: "#000000", themeAccent: "#ffffff" })))).toBe(true);
      expect(await rejected(() => admin.regenerateTableQr(w.tables[0].id))).toBe(true);
    }
    expect(await db.staff.count()).toBe(4);
  });

  it("the retired kitchen account can do nothing: no screen, no waiter or admin action, no session", async () => {
    await signInAs(w.staff.kitchen.id);
    expect(await getStaff(), "retired kitchen account still has a session").toBeNull();
    expect((await claimTable(w.tables[0].id)).ok).toBe(false);
    expect((await clearTable(w.tables[0].id)).ok).toBe(false);
    expect((await waiterGET()).status).toBe(401);
    expect(await rejected(() => admin.deleteItem(w.menu.espresso.id))).toBe(true);
  });

  it("waiters (and admins) do the steps the kitchen used to do; customers cannot", async () => {
    await seat(w);
    const id = await orderAt(w);
    await signInAs(null);
    expect((await advanceOrder(id, "PLACED")).ok).toBe(false);
    await signInAs(w.staff.waiter.id);
    expect((await advanceOrder(id, "PLACED")).ok).toBe(true);
    await signInAs(w.staff.admin.id);
    expect((await advanceOrder(id, "PREPARING")).ok).toBe(true);
  });

  it("an admin cannot create a new Kitchen account", async () => {
    await signInAs(w.staff.admin.id);
    const r = await admin.createStaff(null, fd({ name: "Chef 2", pin: "8642", role: "KITCHEN" }));
    expect(r?.ok).toBe(false);
    expect(await db.staff.count({ where: { name: "Chef 2" } })).toBe(0);
  });
});

describe("E. tampering with the order request", () => {
  beforeEach(async () => {
    await seat(w);
  });
  const attempt = (cart: unknown) => placeOrder(w.tables[0].qrToken, cart as never);

  it("rejects bad quantities", async () => {
    for (const q of [0, -1, -5, 21, 1e9, Infinity, NaN, "abc", null, undefined, {}, []]) {
      const r = await attempt([{ menuItemId: w.menu.espresso.id, quantity: q, selectedOptions: {} }]);
      expect(r.ok, `quantity ${String(q)} accepted`).toBe(false);
    }
    expect(await db.order.count()).toBe(0);
  });

  it("decimal quantities: never bills for a different amount than the stored quantity", async () => {
    const r = await attempt([{ menuItemId: w.menu.espresso.id, quantity: 1.5, selectedOptions: {} }]);
    const o = await db.order.findFirst({ include: { items: true } });
    if (r.ok) {
      expect(Number.isInteger(o!.items[0].quantity)).toBe(true);
      expect(o!.total).toBe(o!.items[0].quantity * 250);
    }
  });

  it("ignores client-supplied price/total/name; total is computed from the DB", async () => {
    const r = await attempt([{ menuItemId: w.menu.matcha.id, quantity: 2, selectedOptions: {}, unitPrice: 1, price: 1, total: 1, name: "Free" }]);
    expect(r.ok).toBe(true);
    const o = await db.order.findFirstOrThrow({ include: { items: true } });
    expect(o.total).toBe(1000);
    expect(o.items[0].unitPrice).toBe(500);
    expect(o.items[0].name).toBe("Classic Matcha");
  });

  it("drops unknown option names and invalid choices (falls back to defaults)", async () => {
    await attempt([
      { menuItemId: w.menu.milkTea.id, quantity: 1, selectedOptions: { "Sugar level": "9000%", "Free drink": "yes", "Ice level": "Extra ice" } },
    ]);
    const i = await db.orderItem.findFirstOrThrow();
    expect(i.selectedOptions).toEqual({ "Sugar level": "100%", "Ice level": "Extra ice" });
  });

  it("survives malformed carts without a server error", async () => {
    for (const cart of [null, undefined, "x", 5, {}, [null], [{}], [{ menuItemId: 5, quantity: 1 }], [{ menuItemId: "nope", quantity: 1 }]]) {
      let threw = false;
      let r;
      try {
        r = await attempt(cart);
      } catch {
        threw = true;
      }
      expect(threw, `cart ${JSON.stringify(cart)} caused an unhandled exception`).toBe(false);
      expect(r?.ok).toBe(false);
    }
  });

  it("caps lines, note length, and does not accept items from another restaurant", async () => {
    const many = Array.from({ length: 51 }, () => ({ menuItemId: w.menu.espresso.id, quantity: 1, selectedOptions: {} }));
    expect((await attempt(many)).ok).toBe(false);

    const r2 = await db.restaurant.create({ data: { name: "Other" } });
    const cat = await db.menuCategory.create({ data: { restaurantId: r2.id, name: "X" } });
    const foreign = await db.menuItem.create({ data: { categoryId: cat.id, name: "Foreign", price: 1 } });
    expect((await attempt([{ menuItemId: foreign.id, quantity: 1, selectedOptions: {} }])).ok).toBe(false);

    await attempt([{ menuItemId: w.menu.espresso.id, quantity: 1, selectedOptions: {}, notes: "x".repeat(5000) }]);
    expect((await db.orderItem.findFirstOrThrow()).notes!.length).toBeLessThanOrEqual(200);
  });

  it("a customer's token only ever touches its own table", async () => {
    await seat(w, 5);
    await placeOrder(w.tables[5].qrToken, [line(w.menu.espresso.id)]);
    const o = await db.order.findFirstOrThrow();
    expect(o.tableId).toBe(w.tables[5].id);
    // table 0's token cannot pay for / call on table 5's order
    const other = await db.order.findFirstOrThrow({ where: { tableId: w.tables[5].id } });
    expect((await claimPayment(w.tables[0].qrToken, other.id)).ok).toBe(false);
  });

  it("customer cannot mark an order paid — 'I've paid' only raises a flag", async () => {
    const id = await orderAt(w);
    await advanceTo(w, id, "AWAITING_PAYMENT");
    await claimPayment(w.tables[0].qrToken, id);
    const o = await db.order.findUniqueOrThrow({ where: { id } });
    expect(o.status).toBe("AWAITING_PAYMENT");
    expect(o.paidAt).toBeNull();
    expect(o.paymentClaimedAt).not.toBeNull();
  });
});

describe("E. QR tokens", () => {
  it("are random, long and unique — not sequential/guessable", async () => {
    const tokens = w.tables.map((t) => t.qrToken);
    expect(new Set(tokens).size).toBe(20);
    tokens.forEach((t) => expect(t.length).toBeGreaterThanOrEqual(16));
    tokens.forEach((t) => expect(t).not.toMatch(/^\d+$/));
    await signInAs(w.staff.admin.id);
    await admin.createTable(null, fd({ number: "50" }));
    const fresh = await db.table.findFirstOrThrow({ where: { number: 50 } });
    expect(fresh.qrToken.length).toBeGreaterThanOrEqual(16);
  });
});

describe("E. PIN login & sessions", () => {
  it("stores PINs hashed, never in plaintext", async () => {
    const rows = await db.staff.findMany();
    for (const r of rows) {
      expect(Object.values(PINS)).not.toContain(r.pin);
      expect(r.pin).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("valid PIN signs in and redirects by role; wrong PIN does not", async () => {
    await expect(login(PINS.WAITER)).rejects.toThrow(/NEXT_REDIRECT:\/staff\/waiter/);
    expect((await getStaff())?.role).toBe("WAITER");
    await signInAs(null);
    // the old Kitchen PIN is correct but the screen is gone: a clear message, and no session
    const k = await login(PINS.KITCHEN);
    expect(k.ok === false && /kitchen screen has been removed/i.test(k.error)).toBe(true);
    expect(await getStaff()).toBeNull();
    expect(await db.loginFailure.count(), "a correct PIN must not count as a failed guess").toBe(0);
    await signInAs(null);
    expect(await login("0000")).toEqual({ ok: false, error: "Incorrect PIN" });
    expect(await getStaff()).toBeNull();
  });

  it("malformed PINs are rejected without a DB round trip crash", async () => {
    for (const p of ["", "abc", "12", "123456789", "12 34", "1234; drop table", "' OR 1=1 --"]) {
      expect((await login(p)).ok, `pin ${p}`).toBe(false);
    }
  });

  it("locks out repeated guesses from one address", async () => {
    setHeader("x-forwarded-for", "10.0.0.1");
    for (let i = 0; i < 8; i++) await login("0000");
    const r = await login(PINS.ADMIN); // even the correct PIN is refused while locked
    expect(r.ok).toBe(false);
  });

  it("lockout cannot be bypassed by rotating X-Forwarded-For (brute force of a 4-digit PIN)", async () => {
    let unlocked: string | null = null;
    for (let i = 0; i < 30 && !unlocked; i++) {
      setHeader("x-forwarded-for", `203.0.113.${i}`);
      const r = await login("0000");
      if (r.ok === false && r.error === "Incorrect PIN") continue;
    }
    // 30 guesses from "30 different addresses" — an attacker controlling the header gets unlimited guesses.
    setHeader("x-forwarded-for", "203.0.113.250");
    const r = await login("0001");
    expect(r.ok === false && r.error.startsWith("Too many"), "attempts were never throttled while the header changed").toBe(true);
  });

  it("rejects tampered, expired and unsigned cookies", async () => {
    await signInAs(w.staff.admin.id);
    const good = jar.get("riversidecoffee_staff")!;
    const [id, exp, fp, sig] = good.split(".");
    const signed = (payload: string, secret = process.env.AUTH_SECRET!) =>
      `${payload}.${createHmac("sha256", secret).update(`session:${payload}`).digest("base64url")}`;
    expect(await getStaff()).not.toBeNull(); // sanity: the untouched cookie works

    jar.set("riversidecoffee_staff", `${id}.${exp}.${fp}.${sig.slice(0, -2)}xx`); // damaged signature
    expect(await getStaff()).toBeNull();

    jar.set("riversidecoffee_staff", `${w.staff.waiter.id}.${exp}.${fp}.${sig}`); // swap identity, keep signature
    expect(await getStaff()).toBeNull();

    jar.set("riversidecoffee_staff", `${id}.${Number(exp) + 86400000}.${fp}.${sig}`); // extend own expiry, keep signature
    expect(await getStaff()).toBeNull();

    jar.set("riversidecoffee_staff", signed(`${id}.${Date.now() + 3600_000}.${fp}`, "wrong-secret")); // signed with a guessed secret
    expect(await getStaff()).toBeNull();

    jar.set("riversidecoffee_staff", signed(`${id}.${Date.now() - 1000}.${fp}`)); // correctly signed but expired
    expect(await getStaff()).toBeNull();

    jar.set("riversidecoffee_staff", signed(`${id}.${Date.now() + 3600_000}.wrongfinger`)); // validly signed, wrong PIN fingerprint
    expect(await getStaff()).toBeNull();

    for (const junk of ["", "a.b", "a.b.c.d", "....", "\u0000"]) {
      jar.set("riversidecoffee_staff", junk);
      expect(await getStaff()).toBeNull();
    }
  });

  it("a live session dies as soon as admin deletes that staff member", async () => {
    await signInAs(w.staff.waiter.id);
    expect((await claimTable(w.tables[0].id)).ok).toBe(true);
    await signInAs(w.staff.admin.id);
    expect((await admin.deleteStaff(w.staff.waiter.id)).ok).toBe(true);
    await signInAs(w.staff.waiter.id); // same (still validly signed) cookie
    expect(await getStaff()).toBeNull();
    expect((await claimTable(w.tables[1].id)).ok).toBe(false);
  });

  it("a live session also dies when admin resets that person's PIN (e.g. an employee who left)", async () => {
    await signInAs(w.staff.waiter.id);
    const cookie = jar.get("riversidecoffee_staff")!;
    expect(await getStaff()).not.toBeNull();
    await signInAs(w.staff.admin.id);
    expect((await admin.resetStaffPin(null, fd({ id: w.staff.waiter.id, pin: "7777" }))).ok).toBe(true);
    jar.set("riversidecoffee_staff", cookie); // the old phone still holds the old cookie
    expect(await getStaff(), "session survived a PIN reset").toBeNull();
    expect((await claimTable(w.tables[0].id)).ok).toBe(false);
  });

  it("a PIN reset takes effect for new logins, old PIN stops working", async () => {
    await signInAs(w.staff.admin.id);
    expect((await admin.resetStaffPin(null, fd({ id: w.staff.waiter.id, pin: "7777" }))).ok).toBe(true);
    await signInAs(null);
    expect((await login(PINS.WAITER)).ok).toBe(false);
    await expect(login("7777")).rejects.toThrow(/NEXT_REDIRECT/);
  });

  it("login `next` redirect cannot leave the /staff area", async () => {
    for (const next of ["//evil.com", "https://evil.com", "/order/x", "/staff/login", "javascript:alert(1)"]) {
      await signInAs(null);
      await expect(login(PINS.WAITER, next)).rejects.toThrow(/NEXT_REDIRECT:\/staff\/waiter$/);
    }
  });

  it("logout clears the session", async () => {
    await signInAs(w.staff.admin.id);
    await expect(logout()).rejects.toThrow(/NEXT_REDIRECT/);
    expect(await getStaff()).toBeNull();
  });

  it("same PIN in two branches: the login must not be ambiguous", async () => {
    const r2 = await db.restaurant.create({ data: { name: "Second" } });
    const b2 = await db.branch.create({ data: { restaurantId: r2.id, name: "B2" } });
    await db.staff.create({ data: { branchId: b2.id, name: "Zed", role: "ADMIN", pin: hashPin(PINS.WAITER) } });
    // PIN 1111 now exists in two branches. Login looks up by PIN alone.
    let landed: string | undefined;
    try {
      await login(PINS.WAITER);
    } catch {}
    landed = (await getStaff())?.branchId;
    expect(landed, "login with a PIN shared across branches must not pick an arbitrary branch").toBeUndefined();
  });
});

describe("E. admin input validation", () => {
  beforeEach(async () => {
    await signInAs(w.staff.admin.id);
  });
  it("rejects bad prices, table numbers, colours, urls, till numbers", async () => {
    const cat = (await db.menuCategory.findFirstOrThrow()).id;
    for (const price of ["-1", "1.5", "abc", "1000001"]) {
      expect((await admin.createItem(null, fd({ categoryId: cat, name: "X", price }))).ok, `price ${price}`).toBe(false);
    }
    for (const n of ["0", "-1", "1000", "1.5", "abc", ""]) {
      expect((await admin.createTable(null, fd({ number: n }))).ok, `table ${n}`).toBe(false);
    }
    expect((await admin.createTable(null, fd({ number: "3" }))).ok).toBe(false); // duplicate number
    const settings = { name: "Riverside Coffee", themePrimary: "#4B2E83", themeAccent: "#F4B6C8" };
    expect((await admin.updateRestaurant(null, fd({ ...settings, themePrimary: "red" }))).ok).toBe(false);
    expect((await admin.updateRestaurant(null, fd({ ...settings, themePrimary: "#fff; background:url(x)" }))).ok).toBe(false);
    expect((await admin.updateRestaurant(null, fd({ ...settings, logoUrl: "javascript:alert(1)" }))).ok).toBe(false);
    expect((await admin.updateRestaurant(null, fd({ ...settings, tillNumber: "12ab" }))).ok).toBe(false);
    expect((await admin.updateRestaurant(null, fd({ ...settings, tillNumber: "123456" }))).ok).toBe(true);
  });
  it("an item cannot be created with a blank price (would silently become a free item)", async () => {
    const cat = (await db.menuCategory.findFirstOrThrow()).id;
    expect((await admin.createItem(null, fd({ categoryId: cat, name: "Blank", price: "" }))).ok).toBe(false);
    expect((await admin.createItem(null, fd({ categoryId: cat, name: "Blank", price: "   " }))).ok).toBe(false);
  });
  it("cannot delete the last admin or yourself", async () => {
    expect((await admin.deleteStaff(w.staff.admin.id)).ok).toBe(false);
  });
  it("cannot reuse a PIN already used in the branch", async () => {
    expect((await admin.createStaff(null, fd({ name: "Dup", pin: PINS.WAITER, role: "WAITER" }))).ok).toBe(false);
    expect((await admin.createStaff(null, fd({ name: "Bad", pin: "12", role: "WAITER" }))).ok).toBe(false);
    expect((await admin.createStaff(null, fd({ name: "Bad", pin: "5555", role: "GOD" }))).ok).toBe(false);
  });
  it("cannot edit another restaurant's menu", async () => {
    const r2 = await db.restaurant.create({ data: { name: "Other" } });
    const cat = await db.menuCategory.create({ data: { restaurantId: r2.id, name: "X" } });
    const item = await db.menuItem.create({ data: { categoryId: cat.id, name: "Theirs", price: 100 } });
    expect(await rejected(() => admin.deleteItem(item.id))).toBe(true);
    expect(await rejected(() => admin.setItemAvailable(item.id, false))).toBe(true);
    expect((await admin.updateItem(null, fd({ id: item.id, name: "Mine", price: "1" }))).ok).toBe(false);
    expect((await db.menuItem.findUniqueOrThrow({ where: { id: item.id } })).name).toBe("Theirs");
  });
});

describe("E. cookies work over plain HTTP on the shop Wi-Fi (README LAN mode) and are Secure over HTTPS", () => {
  const original = { env: process.env.NODE_ENV, base: process.env.PUBLIC_BASE_URL };
  afterEach(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = original.env;
    if (original.base === undefined) delete process.env.PUBLIC_BASE_URL;
    else process.env.PUBLIC_BASE_URL = original.base;
  });
  const asProduction = () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    delete process.env.PUBLIC_BASE_URL;
  };

  it("staff and customer cookies are NOT marked Secure when the site is served over http:// (a Secure cookie would be dropped and nobody could sign in)", async () => {
    asProduction();
    setHeader("x-forwarded-for", "10.9.9.9");
    await login(PINS.WAITER).catch(() => {});
    expect(cookieOptions.get("riversidecoffee_staff")?.secure, "staff cookie is Secure on http").toBeFalsy();
    await seat(w, 0, "waiter", { join: false });
    await joinTable(w.tables[0].qrToken);
    expect(cookieOptions.get(`zs_${w.tables[0].qrToken}`)?.secure, "customer cookie is Secure on http").toBeFalsy();
  });

  it("they ARE Secure and httpOnly behind https (x-forwarded-proto, or an https PUBLIC_BASE_URL)", async () => {
    asProduction();
    setHeader("x-forwarded-proto", "https");
    setHeader("x-forwarded-for", "10.9.9.8");
    await login(PINS.WAITER).catch(() => {});
    expect(cookieOptions.get("riversidecoffee_staff")).toMatchObject({ secure: true, httpOnly: true });
    await seat(w, 0, "waiter", { join: false });
    await joinTable(w.tables[0].qrToken);
    expect(cookieOptions.get(`zs_${w.tables[0].qrToken}`)).toMatchObject({ secure: true, httpOnly: true });

    resetHeaders();
    process.env.PUBLIC_BASE_URL = "https://riversidecoffee.example.com";
    await login(PINS.ADMIN).catch(() => {});
    expect(cookieOptions.get("riversidecoffee_staff")?.secure).toBe(true);
  });
});

describe("E. guest Wi-Fi and wallpaper settings", () => {
  const settings = (over: Record<string, string> = {}) =>
    fd({ name: "Riverside Coffee", tillNumber: "123456", themePrimary: "#4B2E83", themeAccent: "#F4B6C8", logoUrl: "/riversidecoffee-logo.svg", wallpaperUrl: "", wifiName: "", wifiPassword: "", ...over });

  it("validates the Wi-Fi name and password, and only admin can change them", async () => {
    await signInAs(w.staff.admin.id);
    expect((await admin.updateRestaurant(null, settings({ wifiName: "x".repeat(33) })))?.ok).toBe(false);
    expect((await admin.updateRestaurant(null, settings({ wifiName: "Riverside Coffee Guest", wifiPassword: "short" })))?.ok).toBe(false);
    expect((await admin.updateRestaurant(null, settings({ wallpaperUrl: "javascript:alert(1)" })))?.ok).toBe(false);
    expect((await admin.updateRestaurant(null, settings({ wifiName: "Riverside Coffee Guest", wifiPassword: "pass word 1" })))?.ok).toBe(true);
    const r = await db.restaurant.findFirstOrThrow();
    expect([r.wifiName, r.wifiPassword]).toEqual(["Riverside Coffee Guest", "pass word 1"]);
    // a password without a network name is dropped, not stored
    await admin.updateRestaurant(null, settings({ wifiName: "", wifiPassword: "orphan-password" }));
    expect((await db.restaurant.findFirstOrThrow()).wifiPassword).toBeNull();
    // other roles cannot
    await signInAs(w.staff.waiter.id);
    expect(await rejected(() => admin.updateRestaurant(null, settings({ wifiName: "Evil", wifiPassword: "12345678" })))).toBe(true);
    await signInAs(null);
    expect(await rejected(() => admin.updateRestaurant(null, settings({ wifiName: "Evil", wifiPassword: "12345678" })))).toBe(true);
  });

  it("the Wi-Fi password never reaches a customer's phone (public API, menu data, page state)", async () => {
    await signInAs(w.staff.admin.id);
    await admin.updateRestaurant(null, settings({ wifiName: "Riverside Coffee Guest", wifiPassword: "TopSecret-Wifi-99", wallpaperUrl: "/wall.jpg" }));
    await signInAs(null);
    await seat(w);
    const { getTableWithMenu, getPublicState } = await import("@/lib/public");
    const { readDeviceToken } = await import("@/lib/seating");
    const everything = JSON.stringify([
      await getTableWithMenu(w.tables[0].qrToken),
      await getPublicState(w.tables[0].qrToken, readDeviceToken(w.tables[0].qrToken)),
      await (await publicGET(new Request("http://x"), { params: { qrToken: w.tables[0].qrToken } })).json(),
    ]);
    expect(everything).not.toContain("TopSecret-Wifi-99");
    expect(everything).not.toContain("wifiPassword");
    expect(everything).toContain("/wall.jpg"); // the wallpaper itself is public
  });
});
