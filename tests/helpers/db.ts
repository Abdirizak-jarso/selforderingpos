import { PrismaClient } from "@prisma/client";
import { randomBytes } from "crypto";
import { assertTestDb } from "../setup/loadTestEnv";
import { hashPin } from "../../src/lib/pin";
import { SUGAR_ICE_OPTIONS } from "../../src/lib/menu";
import { clearSession, resetHeaders } from "./session";
import { defaultPhoneJar } from "./phones";

assertTestDb();
export const db = new PrismaClient();

export const PINS = { ADMIN: "1234", WAITER: "1111", KITCHEN: "2222", WAITER2: "3333" } as const;

export type World = Awaited<ReturnType<typeof seedWorld>>;

/** Wipe every table. Guarded so it can only ever run on a *_test database. */
export async function resetDb() {
  assertTestDb();
  await db.$executeRawUnsafe(
    `TRUNCATE "LoginFailure","SeatDevice","StockMovement","StockLevel","MenuImage","Review","OrderItem","Order","WaiterCall","ItemOption","MenuItem","MenuCategory","Staff","Table","Branch","Restaurant" RESTART IDENTITY CASCADE`,
  );
  clearSession();
  defaultPhoneJar.clear();
  resetHeaders();
}

/** A realistic venue: 1 restaurant, 1 branch, 20 tables, a menu with options, staff of every role. */
export async function seedWorld(opts: { tables?: number } = {}) {
  const restaurant = await db.restaurant.create({ data: { name: "Riverside Coffee", paybillNumber: "630640", paybillAccount: "112300", logoUrl: "/riversidecoffee-logo.svg" } });
  const branch = await db.branch.create({ data: { restaurantId: restaurant.id, name: "Main" } });

  const tables = [];
  for (let n = 1; n <= (opts.tables ?? 20); n++) {
    tables.push(await db.table.create({ data: { branchId: branch.id, number: n, qrToken: randomBytes(12).toString("base64url") } }));
  }

  const drinks = await db.menuCategory.create({ data: { restaurantId: restaurant.id, name: "Drinks", sortOrder: 0 } });
  const mk = async (name: string, price: number, sugarIce = false, available = true) => {
    const item = await db.menuItem.create({ data: { categoryId: drinks.id, name, price, available } });
    if (sugarIce) {
      await db.itemOption.createMany({
        data: SUGAR_ICE_OPTIONS.map((o, i) => ({ menuItemId: item.id, name: o.name, choices: [...o.choices], sortOrder: i })),
      });
    }
    return item;
  };
  const menu = {
    milkTea: await mk("Vanilla Milk Tea", 450, true),
    matcha: await mk("Classic Matcha", 500, true),
    espresso: await mk("Espresso", 250),
    soldOut: await mk("Sold Out Shake", 500, false, false),
  };

  const staffRow = (name: string, role: "ADMIN" | "WAITER" | "KITCHEN", pin: string) =>
    db.staff.create({ data: { branchId: branch.id, name, role, pin: hashPin(pin) } });
  const staff = {
    admin: await staffRow("Admin", "ADMIN", PINS.ADMIN),
    waiter: await staffRow("Amina", "WAITER", PINS.WAITER),
    waiter2: await staffRow("Brian", "WAITER", PINS.WAITER2),
    kitchen: await staffRow("Chef", "KITCHEN", PINS.KITCHEN),
  };

  return { restaurant, branch, tables, menu, staff };
}

/** Sign in as a staff member by writing a real signed cookie into the mocked cookie jar. */
export async function signInAs(staffId: string | null) {
  clearSession();
  if (staffId) {
    await warmAuth();
    authMod!.setStaffSession(staffId, await pinOf(staffId));
  }
}

/**
 * Invoke `fn` while the mocked cookie jar holds `staffId`'s session. The server reads the cookie
 * synchronously at the start of each action, so several of these can be started in the same tick
 * (as different users) and awaited together to simulate genuinely concurrent requests.
 */
export function asStaff<T>(staffId: string | null, fn: () => Promise<T>): Promise<T> {
  clearSession();
  if (staffId) {
    // setStaffSession is synchronous; the module and the PIN hash are cached (see warmAuth / pinOf)
    authMod!.setStaffSession(staffId, pinCache.get(staffId)!);
  }
  return fn();
}
let authMod: typeof import("../../src/lib/auth") | null = null;
const pinCache = new Map<string, string>();
async function pinOf(staffId: string) {
  // Fresh from the DB when the person exists; otherwise the last known hash (lets a test replay a deleted person's cookie).
  const row = await db.staff.findUnique({ where: { id: staffId }, select: { pin: true } });
  if (row) pinCache.set(staffId, row.pin);
  const pin = pinCache.get(staffId);
  if (!pin) throw new Error(`no PIN known for staff ${staffId}`);
  return pin;
}
export async function warmAuth() {
  authMod = await import("../../src/lib/auth");
  for (const s of await db.staff.findMany({ select: { id: true, pin: true } })) pinCache.set(s.id, s.pin);
}
