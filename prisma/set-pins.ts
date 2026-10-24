/**
 * Set the PIN of the admin, waiter and kitchen staff accounts (hashed with the current AUTH_SECRET).
 * Use it after changing AUTH_SECRET (all old PINs stop working), or to replace the demo PINs on a live database.
 *
 *   ADMIN_PIN=482913 WAITER_PIN=735204 KITCHEN_PIN=619847 npm run db:pins
 *
 * It refuses to run if a role has more than one account (use Admin -> Staff for those), and never touches orders.
 */
import { PrismaClient, type StaffRole } from "@prisma/client";
import { hashPin, isValidPin } from "../src/lib/pin";

const prisma = new PrismaClient();
const ROLES: [StaffRole, string | undefined][] = [
  ["ADMIN", process.env.ADMIN_PIN],
  ["WAITER", process.env.WAITER_PIN],
  ["KITCHEN", process.env.KITCHEN_PIN],
];

async function main() {
  const given = ROLES.filter(([, pin]) => pin);
  if (given.length === 0) throw new Error("Set ADMIN_PIN, WAITER_PIN and/or KITCHEN_PIN (4-8 digits).");
  const pins = given.map(([, p]) => p!);
  if (pins.some((p) => !isValidPin(p))) throw new Error("PINs must be 4-8 digits.");
  if (new Set(pins).size !== pins.length) throw new Error("Each role needs a different PIN.");

  for (const [role, pin] of given) {
    const accounts = await prisma.staff.findMany({ where: { role } });
    if (accounts.length !== 1) throw new Error(`Expected exactly one ${role} account, found ${accounts.length}. Use Admin -> Staff instead.`);
    await prisma.staff.update({ where: { id: accounts[0].id }, data: { pin: hashPin(pin!) } });
    console.log(`${role}: PIN updated for "${accounts[0].name}"`);
  }
}

main()
  .catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
