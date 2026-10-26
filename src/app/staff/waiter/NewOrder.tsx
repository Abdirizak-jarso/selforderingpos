"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Minus, Plus, Search, ShoppingBag, X } from "lucide-react";
import { choiceSurcharge, defaultChoice, kes } from "@/lib/format";
import { TABLE_STATE_LABEL, type TableState } from "@/lib/orders";
import { BottomSheet } from "@/components/sheet";
import { Icon, Spinner } from "@/components/ui";
import { placeTakeawayOrder, placeWaiterOrder } from "../actions";

type Stock = { option: string | null; counts: Record<string, number> };
type MenuItem = { id: string; name: string; price: number; stock: Stock | null; options: { name: string; choices: string[] }[] };
type Category = { id: string; name: string; items: MenuItem[] };
type Line = { key: string; menuItemId: string; name: string; unitPrice: number; quantity: number; selectedOptions: Record<string, string>; notes: string };

export type NewOrderTable = { id: string; number: number; state: TableState };

const MAX_QTY = 20;
const lineKey = (id: string, options: Record<string, string>, notes: string) => `${id}|${JSON.stringify(options)}|${notes}`;
/** How many of the item are left (the whole item, or the chosen flavour); null when it isn't counted. */
const leftOf = (item: MenuItem, selected: Record<string, string> = {}): number | null => {
  if (!item.stock) return null;
  return item.stock.option ? (item.stock.counts[selected[item.stock.option] ?? ""] ?? null) : (item.stock.counts[""] ?? null);
};
const outEverywhere = (item: MenuItem) => !!item.stock && Object.values(item.stock.counts).every((n) => n <= 0);
const priceWith = (item: MenuItem, selected: Record<string, string>) => item.price + item.options.reduce((sum, o) => sum + choiceSurcharge(selected[o.name] ?? ""), 0);

/**
 * The waiter's order screen for walk-ins and guests without a phone: pick the table, tap the items, place the order.
 * It becomes an ordinary order for that table (the waiter's name is kept on it), so the rest of the board works as usual.
 */
export function NewOrder({
  tables,
  initialTableId,
  initialMode = "table",
  onClose,
  onPlaced,
}: {
  tables: NewOrderTable[];
  initialTableId: string | null;
  /** Takeaway: a customer at the counter, a ticket of its own with no table. Table: seat the guest at a table. */
  initialMode?: "takeaway" | "table";
  onClose: () => void;
  onPlaced: (message: string) => void;
}) {
  const [mode, setMode] = useState<"takeaway" | "table">(initialMode);
  const [tableId, setTableId] = useState(initialTableId ?? "");
  const [customerName, setCustomerName] = useState("");
  const [paid, setPaid] = useState(false); // takeaway: the customer already paid at the counter
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string>("all");
  const [cart, setCart] = useState<Line[]>([]);
  const [configuring, setConfiguring] = useState<MenuItem | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [short, setShort] = useState(false); // the last attempt failed because a counted item ran out: offer "Sell anyway"
  const [pending, start] = useTransition();
  // One id per order being built: a retried tap returns the same order instead of a second one.
  const requestId = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const load = () => {
    setLoadError(null);
    fetch("/api/staff/menu", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status === 401 ? "Signed out — sign in again." : "Could not load the menu."))))
      .then((d: { categories: Category[] }) => setCategories(d.categories))
      .catch((e: Error) => setLoadError(e.message));
  };
  useEffect(load, []);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!categories) return [];
    return categories
      .filter((c) => active === "all" || c.id === active)
      .map((c) => ({ ...c, items: q ? c.items.filter((i) => i.name.toLowerCase().includes(q)) : c.items }))
      .filter((c) => c.items.length > 0);
  }, [categories, active, q]);

  // A different cart is a different question: forget the last error.
  useEffect(() => {
    setError(null);
    setShort(false);
  }, [cart]);

  const count = cart.reduce((n, l) => n + l.quantity, 0);
  const total = cart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  const table = tables.find((t) => t.id === tableId);

  const add = (item: MenuItem, selected: Record<string, string>, quantity: number, notes = "") => {
    const key = lineKey(item.id, selected, notes);
    setCart((c) => {
      const existing = c.find((l) => l.key === key);
      if (existing) return c.map((l) => (l.key === key ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + quantity) } : l));
      return [...c, { key, menuItemId: item.id, name: item.name, unitPrice: priceWith(item, selected), quantity: Math.min(MAX_QTY, quantity), selectedOptions: selected, notes }];
    });
  };
  const bump = (key: string, by: number) =>
    setCart((c) => c.flatMap((l) => (l.key !== key ? [l] : l.quantity + by <= 0 ? [] : [{ ...l, quantity: Math.min(MAX_QTY, l.quantity + by) }])));
  const setNote = (key: string, notes: string) => setCart((c) => c.map((l) => (l.key === key ? { ...l, notes: notes.slice(0, 200) } : l)));

  const takeaway = mode === "takeaway";
  const where = takeaway ? "takeaway" : table ? `table ${table.number}` : "";
  const place = (sellAnyway = false) => {
    if (!takeaway && !table) return setError("Pick the table first.");
    setError(null);
    setShort(false);
    start(async () => {
      const lines = cart.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, selectedOptions: l.selectedOptions, notes: l.notes.trim() || undefined }));
      const res = takeaway
        ? await placeTakeawayOrder(lines, { requestId: requestId.current, customerName, paid, sellAnyway })
        : await placeWaiterOrder(table!.id, lines, requestId.current, sellAnyway);
      if (!res.ok) {
        setShort(!!res.stock);
        return setError(res.error);
      }
      onPlaced(takeaway ? "Takeaway ticket placed" : `Order placed for table ${table!.number}`);
      onClose();
    });
  };

  return (
    <div data-testid="new-order" role="dialog" aria-modal="true" aria-label="New order" className="fixed inset-0 z-[35] flex flex-col bg-cream">
      <header className="border-b border-black/[0.08] bg-white px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="mx-auto flex max-w-3xl items-center gap-3">
          <h2 className="t-h2 flex-1">New order</h2>
          <button className="btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <Icon as={X} size={18} />
          </button>
        </div>
        <div className="mx-auto mt-3 max-w-3xl">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-ink/5 p-1" role="tablist" aria-label="Order type">
            {([["takeaway", "Takeaway"], ["table", "At a table"]] as const).map(([m, label]) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={`min-h-[40px] rounded-lg text-sm font-medium transition ${mode === m ? "bg-white text-brand shadow-sm" : "text-ink/60"}`}
              >
                {label}
              </button>
            ))}
          </div>
          {takeaway ? (
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="block min-w-[180px] flex-1">
                <span className="label">Name or number (optional)</span>
                <input className="input w-full" maxLength={40} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="to call out when it is ready" />
              </label>
              <label className="flex min-h-[52px] items-center gap-2 text-sm">
                <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--brand))]" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
                Customer has paid
              </label>
            </div>
          ) : (
            <div className="mt-3">
              <label className="label" htmlFor="new-order-table">
                Table
              </label>
              <p className="t-small mb-1.5 text-ink/50">The guest is seated at this table when you place the order.</p>
              <select id="new-order-table" className="input w-full" value={tableId} onChange={(e) => setTableId(e.target.value)}>
                <option value="">Choose a table…</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    Table {t.number} · {TABLE_STATE_LABEL[t.state]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </header>

      <div className="border-b border-black/[0.06] bg-white/70 px-4 py-3">
        <div className="mx-auto max-w-3xl space-y-2.5">
          <label className="relative block">
            <span className="sr-only">Search the menu</span>
            <Icon as={Search} size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink/40" />
            <input className="input w-full !pl-9" placeholder="Search the menu" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {categories && (
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5" role="tablist" aria-label="Menu sections">
              {[{ id: "all", name: "All" }, ...categories].map((c) => (
                <button
                  key={c.id}
                  role="tab"
                  aria-selected={active === c.id}
                  onClick={() => setActive(c.id)}
                  className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm transition ${active === c.id ? "border-brand bg-brand text-white" : "border-black/10 bg-white text-ink/70 hover:bg-brand/5"}`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-28 pt-3">
        <div className="mx-auto max-w-3xl">
          {loadError && (
            <p className="rounded-lg bg-red-600/10 p-3 text-sm text-red-700">
              {loadError}{" "}
              <button className="underline" onClick={load}>
                Try again
              </button>
            </p>
          )}
          {!categories && !loadError && (
            <p className="flex items-center gap-2 py-8 text-ink/50">
              <Spinner /> Loading the menu…
            </p>
          )}
          {categories && visible.length === 0 && <p className="py-8 text-center text-ink/50">Nothing matches “{query}”.</p>}
          {visible.map((c) => (
            <section key={c.id} className="mb-5">
              <h3 className="mb-1 font-serif text-xl font-medium">{c.name}</h3>
              <ul className="divide-y divide-black/[0.06] rounded-2xl bg-white px-3 shadow-sm">
                {c.items.map((item) => {
                  const plain = item.options.length === 0;
                  const inCart = cart.filter((l) => l.menuItemId === item.id).reduce((n, l) => n + l.quantity, 0);
                  const plainLine = plain ? cart.find((l) => l.menuItemId === item.id) : undefined;
                  return (
                    <li key={item.id} className="flex min-h-[56px] items-center gap-3 py-2">
                      <button className="min-w-0 flex-1 text-left" onClick={() => (plain ? add(item, {}, 1) : setConfiguring(item))}>
                        <span className="block font-medium leading-snug">{item.name}</span>
                        <span className="num text-sm text-ink/55">
                          {kes(item.price)}
                          {item.stock && (outEverywhere(item) ? <span className="ml-2 font-medium text-red-700">· out of stock</span> : !item.stock.option && <span className={`ml-2 font-medium ${(leftOf(item) ?? 0) <= 3 ? "text-amber-700" : "text-ink/45"}`}>· {leftOf(item)} left</span>)}
                          {!plain && <span className="ml-2 text-ink/40">· {item.options.map((o) => o.name).join(", ")}</span>}
                        </span>
                      </button>
                      {plainLine ? (
                        <span className="flex items-center gap-1.5">
                          <button className="btn-ghost btn-sm !px-2" aria-label={`Remove one ${item.name}`} onClick={() => bump(plainLine.key, -1)}>
                            <Icon as={Minus} size={16} />
                          </button>
                          <span className="num w-6 text-center font-semibold">{plainLine.quantity}</span>
                          <button className="btn-ghost btn-sm !px-2" aria-label={`Add one ${item.name}`} onClick={() => bump(plainLine.key, 1)}>
                            <Icon as={Plus} size={16} />
                          </button>
                        </span>
                      ) : (
                        <button className="btn-primary btn-sm gap-1" aria-label={plain ? `Add ${item.name}` : `Choose options for ${item.name}`} onClick={() => (plain ? add(item, {}, 1) : setConfiguring(item))}>
                          <Icon as={Plus} size={16} />
                          {!plain && inCart > 0 ? <span className="num">{inCart}</span> : null}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>

      <div className="absolute inset-x-0 bottom-0 border-t border-black/[0.08] bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto max-w-3xl">
          <button className="btn-primary w-full gap-2" disabled={count === 0} onClick={() => setReviewing(true)}>
            <Icon as={ShoppingBag} size={18} />
            {count === 0 ? "Tap items to add them" : (
              <>
                Review order · <span className="num">{count}</span> item{count === 1 ? "" : "s"} · <span className="num">{kes(total)}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {configuring && (
        <ItemSheet
          item={configuring}
          onClose={() => setConfiguring(null)}
          onAdd={(selected, quantity, notes) => {
            add(configuring, selected, quantity, notes);
            setConfiguring(null);
          }}
        />
      )}

      {reviewing && (
        <BottomSheet
          label="Review order"
          onClose={() => !pending && setReviewing(false)}
          footer={
            <div className="space-y-2">
              {error && <p className="rounded-lg bg-red-600/10 p-2.5 text-sm text-red-700">{error}</p>}
              {short && (
                <button className="btn-ghost w-full" disabled={pending} onClick={() => place(true)}>
                  Sell anyway: the stock count will go below zero
                </button>
              )}
              <button className="btn-primary w-full" disabled={pending || count === 0 || (!takeaway && !table)} onClick={() => place()}>
                {pending ? <Spinner /> : takeaway || table ? `Place order for ${where} · ${kes(total)}` : "Pick a table first"}
              </button>
            </div>
          }
        >
          <div className="px-4 pb-4 pt-1">
            <h3 className="t-h2">{takeaway ? "Takeaway" : table ? `Table ${table.number}` : "Review order"}</h3>
            {takeaway && (customerName.trim() || paid) && <p className="mt-1 text-sm text-ink/60">{[customerName.trim(), paid ? "Paid" : ""].filter(Boolean).join(" · ")}</p>}
            {!takeaway && !table && <p className="mt-1 text-sm text-red-700">Close this and choose the table at the top.</p>}
            {cart.length === 0 && <p className="mt-4 text-ink/50">The order is empty.</p>}
            <ul className="mt-3 divide-y divide-black/[0.06]">
              {cart.map((l) => (
                <li key={l.key} className="py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium leading-snug">{l.name}</p>
                      {Object.keys(l.selectedOptions).length > 0 && <p className="text-sm text-ink/55">{Object.values(l.selectedOptions).join(" · ")}</p>}
                      <p className="num text-sm text-ink/55">{kes(l.unitPrice * l.quantity)}</p>
                    </div>
                    <span className="flex items-center gap-1.5">
                      <button className="btn-ghost btn-sm !px-2" aria-label={`Remove one ${l.name}`} onClick={() => bump(l.key, -1)}>
                        <Icon as={Minus} size={16} />
                      </button>
                      <span className="num w-6 text-center font-semibold">{l.quantity}</span>
                      <button className="btn-ghost btn-sm !px-2" aria-label={`Add one ${l.name}`} onClick={() => bump(l.key, 1)}>
                        <Icon as={Plus} size={16} />
                      </button>
                    </span>
                  </div>
                  <input className="input mt-2 w-full !h-10 text-sm" placeholder="Note for the kitchen (optional)" value={l.notes} maxLength={200} onChange={(e) => setNote(l.key, e.target.value)} aria-label={`Note for ${l.name}`} />
                </li>
              ))}
            </ul>
          </div>
        </BottomSheet>
      )}
    </div>
  );
}

/** Options (sugar, flavour, size…), a quantity and an optional note for one item. */
function ItemSheet({ item, onClose, onAdd }: { item: MenuItem; onClose: () => void; onAdd: (selected: Record<string, string>, quantity: number, notes: string) => void }) {
  const [selected, setSelected] = useState<Record<string, string>>(() => Object.fromEntries(item.options.map((o) => [o.name, defaultChoice(o.choices)])));
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState("");
  return (
    <BottomSheet
      label={item.name}
      onClose={onClose}
      footer={
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <button className="btn-ghost btn-sm !px-2" aria-label="One less" disabled={quantity <= 1} onClick={() => setQuantity((n) => n - 1)}>
              <Icon as={Minus} size={16} />
            </button>
            <span className="num w-7 text-center text-lg font-semibold">{quantity}</span>
            <button className="btn-ghost btn-sm !px-2" aria-label="One more" disabled={quantity >= MAX_QTY} onClick={() => setQuantity((n) => n + 1)}>
              <Icon as={Plus} size={16} />
            </button>
          </span>
          <button className="btn-primary flex-1" onClick={() => onAdd(selected, quantity, notes.trim())}>
            Add · <span className="num ml-1">{kes(priceWith(item, selected) * quantity)}</span>
          </button>
        </div>
      }
    >
      <div className="px-4 pb-4 pt-1">
        <h3 className="t-h2">{item.name}</h3>
        <p className="num text-ink/55">{kes(item.price)}</p>
        {item.options.map((o) => (
          <fieldset key={o.name} className="mt-4">
            <legend className="label">{o.name}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={o.name}>
              {o.choices.map((c) => (
                <button
                  key={c}
                  role="radio"
                  aria-checked={selected[o.name] === c}
                  onClick={() => setSelected((s) => ({ ...s, [o.name]: c }))}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-sm transition ${selected[o.name] === c ? "border-brand bg-brand text-white" : "border-black/10 bg-white hover:bg-brand/5"}`}
                >
                  {c}
                  {item.stock?.option === o.name && item.stock.counts[c] !== undefined && (
                    <span className={`block text-xs ${selected[o.name] === c ? "text-white/80" : item.stock.counts[c] <= 0 ? "text-red-700" : "text-ink/45"}`}>{item.stock.counts[c] <= 0 ? "out" : `${item.stock.counts[c]} left`}</span>
                  )}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
        <label className="label mt-4" htmlFor="new-order-note">
          Note for the kitchen (optional)
        </label>
        <input id="new-order-note" className="input w-full" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </BottomSheet>
  );
}
