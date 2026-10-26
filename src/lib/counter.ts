import "server-only";
import { Prisma } from "@prisma/client";
import { randomBytes } from "crypto";
import { prisma } from "./db";

/** Every takeaway ticket shares this seating id, so a retried tap (same request id) returns the same ticket. */
export const COUNTER_SEATING = "counter";
/** Open takeaway tickets at once: far more than a table, because each ticket is a different customer. */
export const MAX_OPEN_TAKEAWAY = 60;

/**
 * The branch's takeaway counter: a table-like place that orders can be attached to, but that is never seated, never
 * shown among the tables and has no QR code. It is created the first time it is needed.
 */
export async function counterTable(branchId: string) {
  const find = () => prisma.table.findFirst({ where: { branchId, isCounter: true } });
  const existing = await find();
  if (existing) return existing;
  try {
    return await prisma.table.create({ data: { branchId, number: 0, isCounter: true, qrToken: randomBytes(18).toString("base64url") } });
  } catch (e) {
    // Two tickets started at the same moment: the other one created it first.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return (await find())!;
    throw e;
  }
}
