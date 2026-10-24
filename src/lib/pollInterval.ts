import type { PublicState } from "./public";

/** Fast while an order is moving, relaxed while a guest browses the menu, slow once the visit is over. */
export const POLL_ACTIVE_MS = 4000;
export const POLL_WAITING_MS = 6000;
export const POLL_DONE_MS = 20000;

/**
 * How often a customer's phone should ask the server for news. Every poll is a serverless call and
 * a database round trip, and both have free-tier limits, so phones that are just sitting on a
 * finished visit poll far less. `finished` = the customer has reviewed or skipped the review.
 */
export function customerPollInterval(state: PublicState, finished: boolean): number {
  const order = state.order;
  if (order) {
    if (order.status === "PAID") return finished || order.reviewed ? POLL_DONE_MS : POLL_WAITING_MS;
    return POLL_ACTIVE_MS; // placed → awaiting payment: status changes are what the customer is watching for
  }
  // No order yet: the guest is browsing the menu; only a friend ordering at the table or the menu changing can matter.
  return POLL_WAITING_MS;
}
