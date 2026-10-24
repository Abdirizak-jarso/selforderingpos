import type { OrderStatus, StaffRole } from "@prisma/client";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  PLACED: "Placed",
  PREPARING: "Preparing",
  READY: "Ready",
  SERVED: "Served",
  AWAITING_PAYMENT: "Awaiting payment",
  PAID: "Paid",
  CANCELLED: "Cancelled",
};

/** Which role may move an order from one status to the next. Orders only move forward. There is no kitchen screen: the waiter (or an admin) does every step. */
export const TRANSITIONS: Record<OrderStatus, { next: OrderStatus; role: StaffRole } | null> = {
  PLACED: { next: "PREPARING", role: "WAITER" },
  PREPARING: { next: "READY", role: "WAITER" },
  READY: { next: "SERVED", role: "WAITER" },
  SERVED: { next: "AWAITING_PAYMENT", role: "WAITER" },
  AWAITING_PAYMENT: { next: "PAID", role: "WAITER" },
  PAID: null,
  CANCELLED: null,
};

export type TableState =
  | "AVAILABLE"
  | "CLAIMED"
  | "IN_PROGRESS"
  | "READY"
  | "SERVED"
  | "AWAITING_PAYMENT"
  | "PAID";

export const TABLE_STATE_LABEL: Record<TableState, string> = {
  AVAILABLE: "Available",
  CLAIMED: "Claimed",
  IN_PROGRESS: "Order in progress",
  READY: "Ready for pickup",
  SERVED: "Served",
  AWAITING_PAYMENT: "Awaiting payment",
  PAID: "Paid — ready to clear",
};

export function tableState(tableStatus: "AVAILABLE" | "CLAIMED", orderStatus?: OrderStatus | null): TableState {
  if (tableStatus === "AVAILABLE") return "AVAILABLE";
  switch (orderStatus) {
    case "PLACED":
    case "PREPARING":
      return "IN_PROGRESS";
    case "READY":
    case "SERVED":
    case "AWAITING_PAYMENT":
    case "PAID":
      return orderStatus;
    default:
      return "CLAIMED";
  }
}

/** The table's live order: the most recent one not yet closed by "Clear table". */
export const activeOrderWhere = { closedAt: null } as const;

/**
 * A table can hold several open orders (a second round, or a friend's phone). The waiter card works on one at a time:
 * the oldest order that still needs handling (new, being prepared, ready to carry over), otherwise the latest one.
 * Pass the orders oldest first.
 */
export function focusOrder<T extends { status: OrderStatus }>(orders: T[]): T | undefined {
  return orders.find((o) => o.status === "PLACED" || o.status === "PREPARING" || o.status === "READY") ?? orders[orders.length - 1];
}

/** Why an order was voided. The admin picks one; the waiter's quick cancel records "Cancelled by waiter". */
export const VOID_REASONS = ["Customer left without paying", "Entered by mistake", "Wrong or duplicate order", "Customer changed their mind", "Other"] as const;
