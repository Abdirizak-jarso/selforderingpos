import "server-only";
import { createHmac, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Staff, StaffRole } from "@prisma/client";
import { prisma } from "./db";
import { cookieSecure } from "./cookieSecurity";

const COOKIE = "riversidecoffee_staff";
const SESSION_HOURS = 14; // roughly one shift

function sign(value: string): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(`session:${value}`).digest("base64url");
}

// A session is bound to the person's current PIN: resetting the PIN signs them out everywhere.
// (Only a slice of the keyed PIN hash goes into the cookie; it can't be used to recover the PIN.)
const pinFingerprint = (pinHash: string) => pinHash.slice(0, 12);

export function setStaffSession(staffId: string, pinHash: string) {
  const expires = Date.now() + SESSION_HOURS * 3600_000;
  const payload = `${staffId}.${expires}.${pinFingerprint(pinHash)}`;
  cookies().set(COOKIE, `${payload}.${sign(payload)}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    expires: new Date(expires),
  });
}

export function clearStaffSession() {
  cookies().delete(COOKIE);
}

export async function getStaff(): Promise<Staff | null> {
  const raw = cookies().get(COOKIE)?.value;
  if (!raw) return null;
  const [staffId, expires, fingerprint, sig] = raw.split(".");
  if (!staffId || !expires || !fingerprint || !sig) return null;
  const expected = Buffer.from(sign(`${staffId}.${expires}.${fingerprint}`));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(expires) < Date.now()) return null;
  const staff = await prisma.staff.findUnique({ where: { id: staffId } });
  if (!staff || pinFingerprint(staff.pin) !== fingerprint) return null;
  // The Kitchen screen was removed. Old Kitchen accounts may stay in the database but can do nothing.
  return staff.role === "KITCHEN" ? null : staff;
}

/** Admins can open every staff view; other roles only their own. */
export function canAccess(staff: Pick<Staff, "role">, role: StaffRole): boolean {
  return staff.role === "ADMIN" || staff.role === role;
}

/** For server components/pages: redirect to the PIN screen if not allowed. */
export async function requireStaffPage(role: StaffRole, path: string): Promise<Staff> {
  const staff = await getStaff();
  if (!staff || !canAccess(staff, role)) redirect(`/staff/login?next=${encodeURIComponent(path)}`);
  return staff;
}

export class AuthError extends Error {}

/** For server actions and route handlers. */
export async function requireStaff(...roles: StaffRole[]): Promise<Staff> {
  const staff = await getStaff();
  if (!staff || !roles.some((r) => canAccess(staff, r))) throw new AuthError("Not signed in");
  return staff;
}
