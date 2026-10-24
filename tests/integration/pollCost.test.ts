import { describe, it, expect, beforeEach, vi } from "vitest";
import { db, resetDb, seedWorld, type World } from "../helpers/db";
import { seat, orderAt, advanceTo } from "../helpers/flow";
import { getPublicState } from "@/lib/public";
import { readDeviceToken } from "@/lib/seating";

// Swap the app's Prisma client (src/lib/db.ts) for one that counts queries, for this file only.
const counter = vi.hoisted(() => ({ queries: 0 }));
vi.mock("@/lib/db", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  (prisma as unknown as { $on: (e: "query", cb: () => void) => void }).$on("query", () => void counter.queries++);
  return { prisma };
});

let w: World;
beforeEach(async () => {
  await resetDb();
  w = await seedWorld();
});

/** Queries run by one call (every query is a network round trip to a hosted database). */
async function queriesFor(fn: () => Promise<unknown>) {
  await fn(); // warm up
  counter.queries = 0;
  await fn();
  return counter.queries;
}

describe("G. a customer poll makes few database queries (each one is a network hop on Neon)", () => {
  it("phone that has joined, with an open order", async () => {
    await seat(w);
    await orderAt(w);
    const token = readDeviceToken(w.tables[0].qrToken);
    const n = await queriesFor(() => getPublicState(w.tables[0].qrToken, token));
    console.log(`[poll cost] joined phone with order: ${n} queries per poll`);
    expect(n).toBeLessThanOrEqual(6); // was 8, in a long chain
  });

  it("phone that has not joined (no cookie)", async () => {
    const n = await queriesFor(() => getPublicState(w.tables[0].qrToken, null));
    console.log(`[poll cost] phone with no cookie: ${n} queries per poll`);
    expect(n).toBeLessThanOrEqual(2); // was 4
  });

  it("the payment details are still returned while the customer is paying", async () => {
    await seat(w);
    const id = await orderAt(w);
    await advanceTo(w, id, "AWAITING_PAYMENT");
    const state = await getPublicState(w.tables[0].qrToken, readDeviceToken(w.tables[0].qrToken));
    expect(state?.order?.status).toBe("AWAITING_PAYMENT");
    expect(state?.payment).toEqual({ paybill: "630640", account: "112300", till: null });
  });
});
