import { describe, it, expect } from "vitest";
import { customerPollInterval, POLL_ACTIVE_MS, POLL_DONE_MS, POLL_WAITING_MS } from "@/lib/pollInterval";
import type { PublicState, PublicOrder } from "@/lib/public";

const order = (status: PublicOrder["status"], reviewed = false): PublicOrder => ({
  id: "o", status, total: 1, createdAt: "", paymentClaimed: false, reviewed, mpesaName: null, items: [],
});
const state = (over: Partial<PublicState>): PublicState => ({
  table: { number: 1, status: "CLAIMED" }, access: "approved", order: null, orders: [], payment: null, ...over,
});

describe("G. customer polling rate", () => {
  it("polls quickly while an order is moving through the kitchen and payment", () => {
    for (const s of ["PLACED", "PREPARING", "READY", "SERVED", "AWAITING_PAYMENT"] as const) {
      expect(customerPollInterval(state({ order: order(s) }), false), s).toBe(POLL_ACTIVE_MS);
    }
  });
  it("polls at a relaxed pace while a guest is just looking at the menu, seated or not", () => {
    expect(customerPollInterval(state({ table: { number: 1, status: "AVAILABLE" }, access: "none" }), false)).toBe(POLL_WAITING_MS);
    expect(customerPollInterval(state({ access: "pending" }), false)).toBe(POLL_WAITING_MS);
  });
  it("relaxes while browsing the menu and while a review is pending", () => {
    expect(customerPollInterval(state({}), false)).toBe(POLL_WAITING_MS);
    expect(customerPollInterval(state({ order: order("PAID") }), false)).toBe(POLL_WAITING_MS);
  });
  it("is slow once the visit is finished (reviewed or skipped)", () => {
    expect(customerPollInterval(state({ order: order("PAID", true) }), false)).toBe(POLL_DONE_MS);
    expect(customerPollInterval(state({ order: order("PAID") }), true)).toBe(POLL_DONE_MS);
  });
  it("never polls slower than the order-status screens need", () => {
    expect(POLL_ACTIVE_MS).toBeLessThanOrEqual(4000);
  });
});
