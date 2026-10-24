import { randomBytes } from "crypto";
import { db, type World } from "../helpers/db";

// Same as lib/seating newSeatingId (that module is server-only).
const newSeatingId = () => randomBytes(12).toString("base64url");

/** Seat a table directly in the DB (as if a waiter had tapped "Claim table"). */
export async function claimTableDb(w: World, idx = 0) {
  await db.table.update({ where: { id: w.tables[idx].id }, data: { status: "CLAIMED", claimedById: w.staff.waiter.id, claimedAt: new Date(), seatingId: newSeatingId() } });
}
