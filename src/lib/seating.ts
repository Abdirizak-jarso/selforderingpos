import "server-only";
import { createHash, randomBytes } from "crypto";
import { cookies } from "next/headers";
import type { SeatDevice, Table } from "@prisma/client";
import { prisma } from "./db";
import { cookieSecure } from "./cookieSecurity";

/**
 * A customer's phone is tied to a *seating*, not just a table: the first order at a free table (or a waiter's "claim")
 * starts a seating, "clear" / "Print receipt" ends it. The QR code only identifies the table; what lets a phone order, pay or review is an
 * approved SeatDevice for the table's current seating, proven by a secret httpOnly cookie.
 */

// How long a phone can still reach its PAID order (to leave a review) after the table is cleared.
export const REVIEW_WINDOW_MS = 6 * 3600_000;
const COOKIE_DAYS = 2;

export const newSeatingId = () => randomBytes(12).toString("base64url");

const cookieName = (qrToken: string) => `zs_${qrToken}`;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The device secret this phone sent for this table (read synchronously, before any await). */
export function readDeviceToken(qrToken: string): string | null {
  return cookies().get(cookieName(qrToken))?.value ?? null;
}

export function setDeviceToken(qrToken: string, token: string) {
  cookies().set(cookieName(qrToken), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: COOKIE_DAYS * 86400,
  });
}

/** The device behind a cookie token, whichever table it belongs to (the caller checks `tableId`). */
export async function findDevice(token: string | null): Promise<SeatDevice | null> {
  return token ? prisma.seatDevice.findUnique({ where: { tokenHash: hashToken(token) } }) : null;
}

export async function deviceFor(table: Pick<Table, "id">, token: string | null): Promise<SeatDevice | null> {
  const device = await findDevice(token);
  return device && device.tableId === table.id ? device : null;
}

/** Is this device approved for the table's *current* seating? */
export function inCurrentSeating(table: Pick<Table, "status" | "seatingId">, device: SeatDevice | null): device is SeatDevice {
  return !!device && device.approved && table.status === "CLAIMED" && !!table.seatingId && device.seatingId === table.seatingId;
}

export type JoinResult = { ok: true; access: "approved" } | { ok: false; error: string };

/** Phones that can be in one seating (a group sharing a table). Past this, a script could be filling the table. */
export const MAX_PHONES_PER_SEATING = 20;

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Make sure this phone belongs to the seating, inside a transaction that already holds the table lock.
 * A phone that is already in it is kept (and approved, if an older version left it waiting). Anyone else gets a new
 * device with a fresh secret; the caller sets the cookie once the transaction has committed.
 * Returns the secret to set, or null when nothing changed, or "full" when the seating has too many phones.
 */
export async function seatPhone(tx: Tx, tableId: string, seatingId: string, device: SeatDevice | null): Promise<string | null | "full"> {
  if (device && device.seatingId === seatingId) {
    if (!device.approved) await tx.seatDevice.update({ where: { id: device.id }, data: { approved: true } });
    return null;
  }
  if ((await tx.seatDevice.count({ where: { tableId, seatingId } })) >= MAX_PHONES_PER_SEATING) return "full";
  const token = randomBytes(24).toString("base64url");
  await tx.seatDevice.create({ data: { tableId, seatingId, tokenHash: hashToken(token), approved: true } });
  return token;
}

/**
 * Called by a phone when the table is already in use (someone has ordered, or a waiter seated it): every phone that
 * scans the table's code joins straight away, so the whole group sees and shares the table's orders.
 */
export async function joinSeating(qrToken: string): Promise<JoinResult> {
  const existingToken = readDeviceToken(qrToken);
  const table = await prisma.table.findUnique({ where: { qrToken } });
  if (!table || table.isCounter) return { ok: false, error: "Unknown table" };
  const current = await deviceFor(table, existingToken);
  if (current && current.approved && current.seatingId === table.seatingId && table.status === "CLAIMED") return { ok: true, access: "approved" };

  const result = await prisma.$transaction(async (tx) => {
    const [locked] = await tx.$queryRaw<{ status: string; seatingId: string | null }[]>`
      SELECT status, "seatingId" FROM "Table" WHERE id = ${table.id} FOR UPDATE`;
    if (locked?.status !== "CLAIMED" || !locked.seatingId) return "closed" as const;
    // A phone left over from an earlier party never slips into the next party's table just by being open (it would see
    // their orders). It joins again only when its owner places an order, which is a deliberate act.
    if (current && current.seatingId !== locked.seatingId) return "leftover" as const;
    return seatPhone(tx, table.id, locked.seatingId, current);
  });
  if (result === "closed") return { ok: false, error: "This table has no orders yet." };
  if (result === "leftover") return { ok: false, error: "This table now has other guests." };
  if (result === "full") return { ok: false, error: "Too many phones are connected to this table — please ask a waiter." };
  if (result) setDeviceToken(qrToken, result);
  return { ok: true, access: "approved" };
}

/** Housekeeping: forget devices from seatings that ended more than a day ago. */
export async function pruneOldDevices(tableId: string, currentSeatingId: string) {
  await prisma.seatDevice.deleteMany({
    where: { tableId, seatingId: { not: currentSeatingId }, createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } },
  });
}
