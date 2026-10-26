"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { GuestReviews, PublicMenu, PublicRestaurant, PublicState } from "@/lib/public";
import { usePoll } from "@/lib/usePoll";
import { customerPollInterval, POLL_ACTIVE_MS } from "@/lib/pollInterval";
import { MenuSkeleton } from "@/components/skeleton";
import { Intro } from "./Intro";
import { Menu } from "./Menu";
import { InvalidCodeScreen, PaymentScreen, ReviewScreen, StatusScreen, ThanksScreen } from "./screens";
import type { CartLine } from "./actions";
import { joinTable, placeOrder } from "./actions";

const newRequestId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export type LocalCartLine = CartLine & { key: string; name: string; unitPrice: number };

type Stored = {
  cart: LocalCartLine[];
  lastOrderId: string | null;
  /** Paid order whose review the customer skipped or finished — show the thank-you screen instead. */
  dismissedOrderId: string | null;
  /** Paid order the guest has finished with ("Start a new order"): hide it so the phone starts over. */
  leftOrderId: string | null;
};

const EMPTY: Stored = { cart: [], lastOrderId: null, dismissedOrderId: null, leftOrderId: null };

function load(key: string): Stored {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...EMPTY, ...JSON.parse(raw) } : EMPTY;
  } catch {
    return EMPTY;
  }
}

export function CustomerApp({
  qrToken,
  restaurant,
  menu,
  reviews,
  initialState,
}: {
  qrToken: string;
  restaurant: PublicRestaurant;
  menu: PublicMenu;
  reviews: GuestReviews;
  initialState: PublicState;
}) {
  const router = useRouter();
  const storageKey = `riversidecoffee:table:${qrToken}`;
  const [stored, setStored] = useState<Stored>(EMPTY);
  const [hydrated, setHydrated] = useState(false);
  // Once the table has orders, the guest sees them by default; "Order more" opens the menu again and "My order" comes back.
  // The film shows once per phone session, and only to a guest who has nothing going on at the table yet.
  const [introDone, setIntroDone] = useState(true);
  const [view, setView] = useState<"auto" | "menu" | "orders">("auto");

  useEffect(() => {
    setStored(load(storageKey));
    try {
      setIntroDone(sessionStorage.getItem(`riversidecoffee:intro:${qrToken}`) === "1");
    } catch {
      setIntroDone(false);
    }
    setHydrated(true);
  }, [storageKey, qrToken]);

  const update = useCallback(
    (patch: Partial<Stored> | ((s: Stored) => Partial<Stored>)) => {
      setStored((prev) => {
        const next = { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) };
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    [storageKey],
  );

  const pollUrl = hydrated ? `/api/public/table/${qrToken}` : null;
  // The rate depends on what the latest state says, so it lives in state and is updated after each poll.
  const [pollMs, setPollMs] = useState(POLL_ACTIVE_MS);
  const { data, error, gone, refresh } = usePoll<PublicState>(pollUrl, pollMs, initialState);
  const state = data ?? initialState;
  // A paid order stays reachable on this phone for a few hours (to review it). Once the guest taps "Start a new
  // order" we stop showing it, otherwise that button would just bring the same thank-you screen back.
  const rawOrder = state.order;
  const leftOrder = !!rawOrder && rawOrder.status === "PAID" && stored.leftOrderId === rawOrder.id;
  const order = leftOrder ? null : rawOrder;
  const finished = !!order && order.status === "PAID" && stored.dismissedOrderId === order.id;
  useEffect(() => {
    setPollMs(customerPollInterval({ ...state, order }, finished));
  }, [state, order, finished]);

  // The table already has orders (or a waiter seated it): this phone joins it, so the whole group sees the same orders.
  // On a free table there is nothing to join; the first order opens it.
  const joining = useRef(false);
  useEffect(() => {
    if (!hydrated || state.table.status !== "CLAIMED" || state.access === "approved" || joining.current) return;
    joining.current = true;
    joinTable(qrToken)
      .catch(() => {})
      .finally(() => {
        joining.current = false;
        refresh();
      });
  }, [hydrated, state.table.status, state.access, qrToken, refresh]);

  // Remember the live order so this phone can still reach it (e.g. to review) after the table is cleared.
  useEffect(() => {
    if (order && order.id !== stored.lastOrderId && order.id !== stored.dismissedOrderId) update({ lastOrderId: order.id });
  }, [order, stored.lastOrderId, stored.dismissedOrderId, update]);

  useEffect(() => {
    if (!order) setView("auto");
  }, [order]);

  // An order was placed: the intro has done its job for this visit. Forget that it was seen, so when the table is
  // released and this phone scans again, the film plays again instead of going straight to the menu.
  const hasOrder = !!order;
  useEffect(() => {
    if (!hasOrder) return;
    try {
      sessionStorage.removeItem(`riversidecoffee:intro:${qrToken}`);
    } catch {}
    setIntroDone(false);
  }, [hasOrder, qrToken]);

  const cartTotal = useMemo(() => stored.cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0), [stored.cart]);

  // One id per cart: if the response is lost and the customer taps again, the server returns the same order.
  const requestId = useRef<string | null>(null);
  useEffect(() => {
    requestId.current = null;
  }, [stored.cart]);

  // True while this phone has sent an order and not heard the answer (a lost response). If the order then turns up in the
  // table's orders, it was saved: empty the cart and show it, instead of leaving the guest on the cart.
  const sendUnconfirmed = useRef(false);
  const newestOrderId = order?.id ?? null;
  useEffect(() => {
    if (sendUnconfirmed.current && newestOrderId) {
      sendUnconfirmed.current = false;
      update({ cart: [], lastOrderId: newestOrderId });
      setView("auto");
    }
  }, [newestOrderId, update]);

  const submitOrder = useCallback(async (): Promise<string | null> => {
    requestId.current ??= newRequestId();
    sendUnconfirmed.current = true;
    const res = await placeOrder(
      qrToken,
      stored.cart.map(({ menuItemId, quantity, selectedOptions, notes }) => ({ menuItemId, quantity, selectedOptions, notes })),
      requestId.current,
    );
    sendUnconfirmed.current = false; // the server answered, so there is nothing left to guess
    if (!res.ok) {
      router.refresh(); // pick up menu availability changes
      await refresh();
      return res.error;
    }
    update({ cart: [], lastOrderId: res.orderId });
    setView("auto");
    await refresh();
    return null;
  }, [qrToken, stored.cart, update, refresh, router]);

  const screen = (() => {
    if (gone) return <InvalidCodeScreen restaurant={restaurant} />;
    if (!hydrated) return <MenuSkeleton />;
    if (order) {
      if (order.status === "PAID") {
        return order.reviewed || stored.dismissedOrderId === order.id ? (
          <ThanksScreen
            restaurant={restaurant}
            onDone={() => update({ lastOrderId: null, dismissedOrderId: order.id, leftOrderId: order.id })}
          />
        ) : (
          <ReviewScreen qrToken={qrToken} order={order} onDone={refresh} onSkip={() => update({ dismissedOrderId: order.id })} />
        );
      }
      if (order.status === "AWAITING_PAYMENT") {
        return <PaymentScreen qrToken={qrToken} order={order} restaurant={restaurant} payment={state.payment ?? { paybill: restaurant.paybillNumber, account: restaurant.paybillAccount, till: restaurant.tillNumber }} onClaimed={refresh} />;
      }
      // Someone with something in their cart stays on the menu, so a friend's order never pulls them away.
      if (view === "orders" || (view === "auto" && stored.cart.length === 0)) {
        return <StatusScreen qrToken={qrToken} order={order} orders={state.orders} tableNumber={state.table.number} restaurant={restaurant} onOrderMore={() => setView("menu")} />;
      }
    }
    // Scanning the QR code opens the intro film, then the menu; the first order is what seats the table.
    if (!introDone && !order && stored.cart.length === 0) {
      return (
        <Intro
          restaurant={restaurant}
          reviews={reviews}
          tableNumber={state.table.number}
          onStart={() => {
            try {
              sessionStorage.setItem(`riversidecoffee:intro:${qrToken}`, "1");
            } catch {}
            setIntroDone(true);
          }}
        />
      );
    }
    return (
      <Menu
        qrToken={qrToken}
        restaurant={restaurant}
        menu={menu}
        reviews={reviews}
        tableNumber={state.table.number}
        cart={stored.cart}
        cartTotal={cartTotal}
        setCart={(fn) => update((s) => ({ cart: fn(s.cart) }))}
        onPlaceOrder={submitOrder}
        onViewOrder={order ? () => setView("orders") : undefined}
      />
    );
  })();

  return (
    <>
      {error && (
        <div className="fixed inset-x-0 top-0 z-50 animate-fade-in bg-ink px-4 py-2 text-center text-[13px] text-white" role="status">{error}</div>
      )}
      {screen}
    </>
  );
}
