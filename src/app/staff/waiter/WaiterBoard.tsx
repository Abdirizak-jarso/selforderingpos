"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Banknote, Bell, Check, ChevronDown, ClipboardList, MoreHorizontal, Plus, ShoppingBag, UserPlus } from "lucide-react";
import type { OrderStatus } from "@prisma/client";
import { usePoll } from "@/lib/usePoll";
import { chime } from "@/lib/chime";
import { kes, minutesAgo, optionSummary } from "@/lib/format";
import { STATUS_LABEL, TABLE_STATE_LABEL, type TableState } from "@/lib/orders";
import { ActionButton, AlertBanner, SoundButton, Toast, useSoundToggle, useWakeLock } from "@/components/staff-ui";
import { Icon } from "@/components/ui";
import { BoardSkeleton } from "@/components/skeleton";
import { NewOrder } from "./NewOrder";
import { StockBar } from "./StockBar";
import { advanceOrder, cancelOrder, claimTable, clearTable, confirmPayment, markTakeawayPaid, printAndRelease } from "../actions";

type WaiterOrder = {
  id: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
  updatedAt: string;
  paymentClaimed: boolean;
  mpesaName?: string | null;
  /** The waiter who typed this order in (a walk-in), or null when the guest ordered from their phone. */
  placedBy?: string | null;
  /** Takeaway: the customer has already paid. */
  paid?: boolean;
  /** Takeaway: the name to call out. */
  customerName?: string | null;
  items: { id: string; name: string; quantity: number; selectedOptions: unknown; notes: string | null }[];
};

type WaiterTable = {
  id: string;
  number: number;
  state: TableState;
  claimedBy: string | null;
  /** The order the card's buttons act on. */
  order: WaiterOrder | null;
  /** Everything open at the table, oldest first. */
  orders: WaiterOrder[];
};

// Left status strip + badge per table state. Only brand, blush, ink tints and the existing green (ready / paid).
const STATE_STYLE: Record<TableState, { badge: string; strip: string }> = {
  AVAILABLE: { badge: "", strip: "bg-ink/10" },
  CLAIMED: { badge: "badge-soft", strip: "bg-blush" },
  IN_PROGRESS: { badge: "badge-soft", strip: "bg-brand/40" },
  READY: { badge: "!bg-green-600/10 !text-green-800", strip: "bg-green-600" },
  SERVED: { badge: "", strip: "bg-brand/60" },
  AWAITING_PAYMENT: { badge: "badge-brand", strip: "bg-brand" },
  PAID: { badge: "!bg-green-600/10 !text-green-800", strip: "bg-green-600" },
};

export function WaiterBoard() {
  const { data, error, refresh } = usePoll<{ tables: WaiterTable[]; takeaway: WaiterOrder[] }>("/api/staff/waiter", 3000);
  const [toast, setToast] = useState<string | null>(null);
  const [newOrder, setNewOrder] = useState<{ mode: "takeaway" | "table"; tableId: string | null } | null>(null); // the waiter's "New order" screen
  const [fresh, setFresh] = useState<Set<string>>(new Set()); // orders that just arrived: their table card glows for a few seconds
  const sound = useSoundToggle("riversidecoffee:waiter:sound");
  useWakeLock(true);

  // Alert when a new order arrives, an order becomes READY, or a customer taps "I've paid"; only a new order also plays the chime.
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const keys = new Set<string>();
    for (const t of data.tables) {
      for (const o of t.orders) {
        // An order the waiter typed in themselves needs no alert or chime; it is still listed as new below.
        if (o.status === "PLACED" && !o.placedBy) keys.add(`new:${o.id}`);
        if (o.status === "READY") keys.add(`ready:${o.id}`);
        if ((o.paymentClaimed || o.mpesaName) && o.status === "AWAITING_PAYMENT") keys.add(`paid:${o.id}`);
      }
    }
    const prev = seen.current;
    seen.current = keys;
    if (!prev) return; // first load: don't alert for things already on screen
    const arrived = Array.from(keys).filter((k) => k.startsWith("new:") && !prev.has(k)).map((k) => k.slice(4));
    if (arrived.length) {
      setFresh((f) => new Set([...Array.from(f), ...arrived]));
      setTimeout(() => setFresh((f) => new Set(Array.from(f).filter((id) => !arrived.includes(id)))), 4000);
    }
    // The loud alert is for a customer placing an order only (not ready / paid events).
    if (arrived.length && sound.on) chime();
  }, [data, sound.on]);

  const tables = data?.tables ?? [];
  const takeaway = data?.takeaway ?? [];
  const ordersWhere = (pick: (o: WaiterOrder) => boolean) => tables.flatMap((t) => t.orders.filter(pick).map((o) => ({ t, o })));
  const newOrders = ordersWhere((o) => o.status === "PLACED");
  const ready = ordersWhere((o) => o.status === "READY");
  // One alert per table: paying settles every open order of the table, so it shows the whole table's amount.
  const paying = tables.flatMap((t) => {
    const o = t.orders.find((x) => x.status === "AWAITING_PAYMENT" && (x.paymentClaimed || !!x.mpesaName));
    return o ? [{ t, o, total: t.orders.reduce((sum, x) => sum + x.total, 0), name: t.orders.find((x) => x.mpesaName)?.mpesaName ?? null }] : [];
  });

  return (
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-4">
      <Toast message={toast} onClose={() => setToast(null)} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="t-h1">Tables</h1>
        {error && <span className="badge !bg-red-600/10 !text-red-700">{error}</span>}
        <div className="ml-auto flex items-center gap-2">
          {/* A customer at the counter: a ticket of its own, paid and handed over like a till. */}
          <button className="btn-primary btn-sm gap-1.5" onClick={() => setNewOrder({ mode: "takeaway", tableId: null })} disabled={!data}>
            <Icon as={ShoppingBag} size={16} /> Takeaway
          </button>
          {/* A walk-in who sits down: one tap opens the order screen with the first free table already chosen. */}
          <button className="btn-ghost btn-sm gap-1.5" onClick={() => setNewOrder({ mode: "table", tableId: tables.find((t) => t.state === "AVAILABLE")?.id ?? null })} disabled={!data}>
            <Icon as={UserPlus} size={16} /> Walk-in at a table
          </button>
          <SoundButton {...sound} />
        </div>
      </div>

      <StockBar onToast={setToast} />

      {(newOrders.length > 0 || ready.length > 0 || paying.length > 0) && (
        <section className="mb-6 space-y-2" aria-live="polite">
          {newOrders.map(({ t, o }) => (
            <AlertBanner
              key={`n${o.id}`}
              icon={ClipboardList}
              title={`Table ${t.number} — new order`}
              detail={
                <>
                  <span>{minutesAgo(o.createdAt)}</span>
                  <OrderLines items={o.items} />
                </>
              }
            >
              <ActionButton className="btn-primary btn-sm" action={() => advanceOrder(o.id, "PLACED")} onDone={refresh} onError={setToast}>
                Start preparing
              </ActionButton>
            </AlertBanner>
          ))}
          {ready.map(({ t, o }) => (
            <AlertBanner key={`r${o.id}`} tone="ready" icon={Bell} title={`Table ${t.number} — order ready for pickup`} detail={`${o.items.reduce((n, i) => n + i.quantity, 0)} items · deliver to table`}>
              <ActionButton className="btn-primary btn-sm" action={() => advanceOrder(o.id, "READY")} onDone={refresh} onError={setToast}>
                Mark served
              </ActionButton>
            </AlertBanner>
          ))}
          {paying.map(({ t, o, total, name }) => (
            <AlertBanner key={`p${o.id}`} icon={Banknote} title={`Table ${t.number} · expecting ${kes(total)}`} detail={`${name ? `M-Pesa name: ${name} · ` : ""}Check the M-Pesa till before confirming`}>
              <ActionButton
                className="btn btn-sm bg-green-600 text-white hover:brightness-95"
                confirm="Tap again to confirm"
                action={() => printAndRelease(o.id)}
                onDone={refresh}
                onError={setToast}
              >
                <Icon as={Check} size={18} /> {name ? "Name matches — confirm & clear table" : "Confirm payment & clear table"}
              </ActionButton>
            </AlertBanner>
          ))}
        </section>
      )}

      {!data && !error && <BoardSkeleton />}

      {takeaway.length > 0 && (
        <section className="mb-6" aria-label="Takeaway tickets">
          <h2 className="t-h2 mb-3">
            Takeaway <span className="num text-ink/40">{takeaway.length}</span>
          </h2>
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {takeaway.map((o) => (
              <TakeawayCard key={o.id} order={o} onChange={refresh} onError={setToast} />
            ))}
          </div>
        </section>
      )}

      {takeaway.length > 0 && <h2 className="t-h2 mb-3">Tables</h2>}
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => (
          <TableCard key={t.id} table={t} fresh={t.orders.some((o) => fresh.has(o.id))} onChange={refresh} onError={setToast} onTakeOrder={() => setNewOrder({ mode: "table", tableId: t.id })} />
        ))}
      </div>

      {newOrder && (
        <NewOrder
          tables={tables.map((t) => ({ id: t.id, number: t.number, state: t.state }))}
          initialTableId={newOrder.tableId}
          initialMode={newOrder.mode}
          onClose={() => setNewOrder(null)}
          onPlaced={(message) => {
            setToast(message);
            refresh();
          }}
        />
      )}
    </div>
  );
}

/** What was ordered: quantity × name, the chosen options, and any note from the guest. */
function OrderLines({ items }: { items: { id: string; name: string; quantity: number; selectedOptions: unknown; notes: string | null }[] }) {
  return (
    <ul className="mt-1 space-y-1 text-sm text-ink">
      {items.map((i) => (
        <li key={i.id}>
          <span className="font-semibold">
            <span className="num">{i.quantity}</span> × {i.name}
          </span>
          {optionSummary(i.selectedOptions) && <span className="block text-ink/60">{optionSummary(i.selectedOptions)}</span>}
          {i.notes && <span className="block italic text-ink/60">“{i.notes}”</span>}
        </li>
      ))}
    </ul>
  );
}

function MoreMenu({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button className="btn-ghost btn-sm gap-1.5" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <Icon as={MoreHorizontal} size={16} />
        More
      </button>
      {open && (
        <div role="menu" className="absolute bottom-full right-0 z-10 mb-2 flex w-56 animate-slide-up flex-col gap-1 rounded-xl border border-black/[0.06] bg-white p-2 shadow-lg">
          {children}
        </div>
      )}
    </div>
  );
}

function TableCard({ table: t, fresh = false, onChange, onError, onTakeOrder }: { table: WaiterTable; fresh?: boolean; onChange: () => void; onError: (m: string) => void; onTakeOrder: () => void }) {
  const router = useRouter();
  const style = STATE_STYLE[t.state];
  const o = t.order;
  const common = { onDone: onChange, onError };

  return (
    <article data-fresh={fresh || undefined} className={`card relative flex flex-col overflow-hidden p-4 pl-5 ${fresh ? "animate-card-glow" : ""}`}>
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${style.strip}`} />
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="label !mb-0">Table</p>
          <p className="num text-[40px] font-semibold leading-none tracking-tight">{t.number}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className={`badge ${style.badge}`}>{TABLE_STATE_LABEL[t.state]}</span>
        </div>
      </div>

      {t.claimedBy && t.state !== "AVAILABLE" && <p className="t-small mt-2 text-ink/50">Seated by {t.claimedBy}</p>}

      {t.orders.map((x, n) => {
        const count = x.items.reduce((sum, i) => sum + i.quantity, 0);
        return (
          // Open while the waiter is handling the order (new, being prepared, ready to carry over); collapsed once served.
          <details key={x.id} className="group mt-3" open={x.status === "PLACED" || x.status === "PREPARING" || x.status === "READY"}>
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                {t.orders.length > 1 && <span className="label !mb-0 block">Order {n + 1}</span>}
                <span className="num">{count}</span> item{count === 1 ? "" : "s"} · <b className="num font-semibold">{kes(x.total)}</b>
                <span className="t-small block text-ink/50">
                  {STATUS_LABEL[x.status]} · {minutesAgo(x.updatedAt)}{x.placedBy ? ` · taken by ${x.placedBy}` : ""}
                </span>
              </span>
              <Icon as={ChevronDown} size={16} className="shrink-0 text-ink/40 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="space-y-1.5 border-t border-black/[0.06] pt-2 text-sm">
              {x.items.map((i) => (
                <li key={i.id}>
                  <span className="num">{i.quantity}</span> × {i.name}
                  {optionSummary(i.selectedOptions) && <span className="t-small block text-ink/50">{optionSummary(i.selectedOptions)}</span>}
                  {i.notes && <span className="t-small block italic text-ink/50">“{i.notes}”</span>}
                </li>
              ))}
            </ul>
          </details>
        );
      })}
      {t.orders.find((x) => x.mpesaName) && (
        <p className="mt-2 text-sm">
          M-Pesa name <b className="font-semibold">{t.orders.find((x) => x.mpesaName)!.mpesaName}</b>
          {o?.status === "AWAITING_PAYMENT" && (
            <>
              {" "}· expecting <b className="num font-semibold">{kes(t.orders.reduce((sum, x) => sum + x.total, 0))}</b>
            </>
          )}
        </p>
      )}
      {t.orders.length > 1 && (
        <p className="mt-2 text-sm">
          Table total <b className="num font-semibold">{kes(t.orders.reduce((sum, x) => sum + x.total, 0))}</b>
        </p>
      )}

      {o?.status === "AWAITING_PAYMENT" && (
        <p className={`mt-3 rounded-lg px-3 py-2 text-sm ${o.paymentClaimed || o.mpesaName ? "bg-green-100 font-medium text-green-900" : "bg-ink/5 text-ink/60"}`}>
          {o.paymentClaimed || o.mpesaName ? `${o.paymentClaimed ? "Customer says they've paid" : "Customer sent their M-Pesa name"} — verify on the till` : "Waiting for customer to pay"}
        </p>
      )}

      <div className="mt-auto flex flex-col gap-2 pt-4">
        {t.state === "AVAILABLE" && (
          <ActionButton className="btn-primary w-full" action={() => claimTable(t.id)} {...common}>
            Claim table
          </ActionButton>
        )}
        {t.state === "CLAIMED" && (
          <>
            <p className="text-sm text-ink/50">Guests are looking at the menu</p>
            <button className="btn-primary w-full" onClick={onTakeOrder}>
              Take order
            </button>
            <ActionButton className="btn-ghost btn-sm w-full" confirm="Tap to release" action={() => clearTable(t.id)} {...common}>
              Release
            </ActionButton>
          </>
        )}
        {t.state === "IN_PROGRESS" && o?.status === "PLACED" && (
          <ActionButton className="btn-primary w-full" action={() => advanceOrder(o.id, "PLACED")} {...common}>
            Start preparing
          </ActionButton>
        )}
        {t.state === "IN_PROGRESS" && o?.status === "PREPARING" && (
          <ActionButton className="btn-primary w-full" action={() => advanceOrder(o.id, "PREPARING")} {...common}>
            Mark ready
          </ActionButton>
        )}
        {t.state === "READY" && (
          <ActionButton className="btn-primary w-full" action={() => advanceOrder(o!.id, "READY")} {...common}>
            Mark served
          </ActionButton>
        )}
        {t.state === "SERVED" && (
          <>
            {/* One step: marks the order paid, releases the table for the next guests, then opens the receipt and its print dialog.
                Two taps, because it cannot be undone. */}
            <ActionButton
              className="btn-primary w-full"
              confirm="Tap again: guest paid, print & release"
              action={async () => {
                const res = await printAndRelease(o!.id);
                if (res.ok) router.push(`/staff/receipt/${o!.id}?print=1`);
                return res;
              }}
              {...common}
            >
              Print receipt
            </ActionButton>
          </>
        )}
        {t.state === "AWAITING_PAYMENT" && (
          <ActionButton className="btn w-full bg-green-600 text-white hover:brightness-95" confirm="Tap again to confirm" action={() => printAndRelease(o!.id)} {...common}>
            <Icon as={Check} size={18} /> {o?.mpesaName ? "Name matches — confirm & clear table" : "Confirm payment & clear table"}
          </ActionButton>
        )}
        {t.state === "PAID" && (
          <>
            <ActionButton className="btn-primary w-full" action={() => clearTable(t.id)} {...common}>
              Clear table
            </ActionButton>
          </>
        )}
        {(t.state === "IN_PROGRESS" || t.state === "READY" || t.state === "SERVED") && (
          <button className="btn-ghost btn-sm w-full gap-1.5" onClick={onTakeOrder}>
            <Icon as={Plus} size={16} /> Add items
          </button>
        )}
        {(t.state === "SERVED" || t.state === "PAID" || (o && o.status !== "PAID")) && (
          <div className="flex items-center gap-2">
            {t.state === "SERVED" && (
              <ActionButton className="btn btn-sm min-w-0 flex-1 bg-green-600 text-white hover:brightness-95" confirm="Tap again: payment received" action={() => confirmPayment(o!.id)} {...common}>
                <Icon as={Check} size={16} /> Confirm payment received
              </ActionButton>
            )}
            {t.state === "PAID" && (
              <Link href={`/staff/receipt/${o!.id}`} className="btn-ghost btn-sm min-w-0 flex-1 text-center">
                Receipt
              </Link>
            )}
            {o && o.status !== "PAID" && (
              <MoreMenu>
                <ActionButton className="btn-ghost btn-sm w-full justify-start !text-red-700" confirm="Tap again to cancel order" action={() => cancelOrder(o.id)} {...common}>
                  Cancel order
                </ActionButton>
              </MoreMenu>
            )}
          </div>
        )}
      </div>
    </article>
  );
}

/** One takeaway customer: prepare, hand over, take payment. Each ticket is on its own, so nothing here affects a table or another customer. */
function TakeawayCard({ order: o, onChange, onError }: { order: WaiterOrder; onChange: () => void; onError: (m: string) => void }) {
  const router = useRouter();
  const common = { onDone: onChange, onError };
  const count = o.items.reduce((sum, i) => sum + i.quantity, 0);
  const strip = o.status === "READY" ? "bg-green-600" : o.status === "SERVED" ? "bg-brand" : "bg-brand/40";
  const unpaidBeforeHandover = !o.paid && (o.status === "PLACED" || o.status === "PREPARING" || o.status === "READY");

  return (
    <article data-testid="takeaway-ticket" className="card relative flex flex-col overflow-hidden p-4 pl-5">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${strip}`} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="label !mb-0">Takeaway</p>
          <p className="truncate text-xl font-semibold leading-tight">{o.customerName || `#${o.id.slice(-4).toUpperCase()}`}</p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <span className={`badge ${o.status === "READY" ? "!bg-green-600/10 !text-green-800" : "badge-soft"}`}>{STATUS_LABEL[o.status]}</span>
          <span className={`badge ${o.paid ? "!bg-green-600/10 !text-green-800" : ""}`}>{o.paid ? "Paid" : "Not paid"}</span>
        </div>
      </div>
      <p className="t-small mt-1 text-ink/50">
        {minutesAgo(o.createdAt)}
        {o.placedBy ? ` · taken by ${o.placedBy}` : ""}
      </p>

      <ul className="mt-3 space-y-1.5 border-t border-black/[0.06] pt-2 text-sm">
        {o.items.map((i) => (
          <li key={i.id}>
            <span className="num">{i.quantity}</span> × {i.name}
            {optionSummary(i.selectedOptions) && <span className="t-small block text-ink/50">{optionSummary(i.selectedOptions)}</span>}
            {i.notes && <span className="t-small block italic text-ink/50">“{i.notes}”</span>}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm">
        <span className="num">{count}</span> item{count === 1 ? "" : "s"} · <b className="num font-semibold">{kes(o.total)}</b>
      </p>

      <div className="mt-auto flex flex-col gap-2 pt-4">
        {o.status === "PLACED" && (
          <ActionButton className="btn-primary w-full" action={() => advanceOrder(o.id, "PLACED")} {...common}>
            Start preparing
          </ActionButton>
        )}
        {o.status === "PREPARING" && (
          <ActionButton className="btn-primary w-full" action={() => advanceOrder(o.id, "PREPARING")} {...common}>
            Mark ready
          </ActionButton>
        )}
        {o.status === "READY" && (
          <ActionButton className="btn-primary w-full" action={() => advanceOrder(o.id, "READY")} {...common}>
            {o.paid ? "Hand over — done" : "Hand over"}
          </ActionButton>
        )}
        {(o.status === "SERVED" || o.status === "AWAITING_PAYMENT") && (
          // Handed over but not paid: one step that takes payment, closes the ticket and opens the receipt to print.
          <ActionButton
            className="btn w-full bg-green-600 text-white hover:brightness-95"
            confirm="Tap again: payment received"
            action={async () => {
              const res = await printAndRelease(o.id);
              if (res.ok) router.push(`/staff/receipt/${o.id}?print=1`);
              return res;
            }}
            {...common}
          >
            <Icon as={Check} size={18} /> Payment received & print receipt
          </ActionButton>
        )}
        <div className="flex items-center gap-2">
          {unpaidBeforeHandover && (
            <ActionButton className="btn btn-sm min-w-0 flex-1 bg-green-600 text-white hover:brightness-95" confirm="Tap again: payment received" action={() => markTakeawayPaid(o.id)} {...common}>
              <Icon as={Check} size={16} /> Mark as paid
            </ActionButton>
          )}
          <Link href={`/staff/receipt/${o.id}`} className="btn-ghost btn-sm min-w-0 flex-1 text-center">
            Receipt
          </Link>
          <MoreMenu>
            <ActionButton className="btn-ghost btn-sm w-full justify-start !text-red-700" confirm="Tap again to cancel ticket" action={() => cancelOrder(o.id)} {...common}>
              Cancel ticket
            </ActionButton>
          </MoreMenu>
        </div>
      </div>
    </article>
  );
}
