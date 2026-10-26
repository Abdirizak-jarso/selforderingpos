"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Minus, Plus, Check, Search, X } from "lucide-react";
import type { GuestReviews, PublicMenu, PublicMenuItem, PublicRestaurant } from "@/lib/public";
import { DrinkImage, Logo, Star, Wordmark } from "@/components/brand";
import { BottomSheet } from "@/components/sheet";
import { Icon, Spinner } from "@/components/ui";
import { choiceSurcharge, defaultChoice, kes, optionSummary } from "@/lib/format";
import { pickRecommendations } from "@/lib/recommend";
import type { LocalCartLine } from "./CustomerApp";
import { RatingLine } from "./screens";

type SetCart = (fn: (cart: LocalCartLine[]) => LocalCartLine[]) => void;

/** Header on the ordering screens: the house mark centred, the table to the right, "My order" to the left once there is one. */
function OrderHeader({ restaurant, tableNumber, onViewOrder }: { restaurant: PublicRestaurant; tableNumber: number; onViewOrder?: () => void }) {
  return (
    <header className="relative bg-[var(--paper)]">
      {restaurant.wallpaperUrl && (
        // The restaurant's own picture (Admin → Settings → Welcome wallpaper) as a banner above the menu.
        <div
          aria-hidden
          data-testid="menu-wallpaper"
          className="h-32 bg-cover bg-center [mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
          style={{ backgroundImage: `url("${restaurant.wallpaperUrl.replace(/"/g, "%22")}")` }}
        />
      )}
      <div className="mx-auto grid max-w-2xl grid-cols-[1fr_auto_1fr] items-center gap-3 px-5 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="flex justify-start">
          {onViewOrder && (
            <button className="btn-ghost btn-sm shrink-0" onClick={onViewOrder}>
              My order
            </button>
          )}
        </div>
        <div className="flex flex-col items-center gap-1.5">
          <Logo src={restaurant.logoUrl} name={restaurant.name} size={40} />
          <Wordmark name={restaurant.name} className="text-[15px] font-medium tracking-[0.42em] text-ink" />
        </div>
        <div className="flex justify-end">
          <span className="num shrink-0 rounded-full border border-black/10 px-3 py-1 text-[13px] text-ink/65">Table {tableNumber}</span>
        </div>
      </div>
    </header>
  );
}

export function Menu({
  qrToken,
  restaurant,
  menu: fullMenuProp,
  reviews,
  tableNumber,
  cart,
  cartTotal,
  setCart,
  onPlaceOrder,
  onViewOrder,
}: {
  qrToken: string;
  restaurant: PublicRestaurant;
  menu: PublicMenu;
  reviews: GuestReviews;
  tableNumber: number;
  cart: LocalCartLine[];
  cartTotal: number;
  setCart: SetCart;
  onPlaceOrder: () => Promise<string | null>;
  /** Set when the table already has orders: goes back to the order status screen. */
  onViewOrder?: () => void;
}) {
  const [openItem, setOpenItem] = useState<PublicMenuItem | null>(null);
  // "Recommended for you": a sheet that slides up once per visit with the most expensive dishes that can be ordered now.
  const picks = useMemo(() => pickRecommendations(fullMenuProp), [fullMenuProp]);
  const [showPicks, setShowPicks] = useState(false);
  const hasPicks = picks.length > 0;
  const emptyCart = cart.length === 0;
  useEffect(() => {
    if (!hasPicks || !emptyCart) return;
    const key = `riversidecoffee:reco:${qrToken}`;
    try {
      if (sessionStorage.getItem(key) === "1") return;
    } catch {}
    const timer = setTimeout(() => {
      setShowPicks(true);
      try {
        sessionStorage.setItem(key, "1");
      } catch {}
    }, 800);
    return () => clearTimeout(timer);
  }, [qrToken, hasPicks, emptyCart]);
  const [reviewing, setReviewing] = useState(false);
  const [activeCat, setActiveCat] = useState(fullMenuProp[0]?.id);
  const [query, setQuery] = useState("");
  // Searching narrows the menu to matching items (by name or description); categories with no match disappear.
  const needle = query.trim().toLowerCase();
  const menu = useMemo(
    () =>
      needle
        ? fullMenuProp
            .map((c) => ({ ...c, items: c.items.filter((i) => `${i.name} ${i.description ?? ""}`.toLowerCase().includes(needle)) }))
            .filter((c) => c.items.length > 0)
        : fullMenuProp,
    [fullMenuProp, needle],
  );
  const tabsRef = useRef<HTMLDivElement>(null);
  const count = cart.reduce((n, l) => n + l.quantity, 0);
  // How many of each drink are already in the order, shown beside its name on the menu.
  const inCartById = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of cart) m.set(l.menuItemId, (m.get(l.menuItemId) ?? 0) + l.quantity);
    return m;
  }, [cart]);

  // Highlight the category currently scrolled into view.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActiveCat(visible[0].target.id.replace("cat-", ""));
      },
      { rootMargin: "-120px 0px -60% 0px" },
    );
    menu.forEach((c) => {
      const el = document.getElementById(`cat-${c.id}`);
      if (el) observer.observe(el);
    });
    return () => observer.disconnect();
  }, [menu, reviewing]);

  // Keep the active tab in view in the horizontal tab strip.
  useEffect(() => {
    tabsRef.current?.querySelector(`[data-cat="${activeCat}"]`)?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [activeCat]);

  if (reviewing) {
    return (
      <CartView
        cart={cart}
        total={cartTotal}
        setCart={setCart}
        onBack={() => setReviewing(false)}
        onConfirm={onPlaceOrder}
      />
    );
  }

  return (
    <div className="min-h-dvh pb-32">
      <OrderHeader restaurant={restaurant} tableNumber={tableNumber} onViewOrder={onViewOrder} />

      <div className="bg-[var(--paper)]">
        <div className="relative mx-auto max-w-2xl px-5 pb-3 pt-1">
          <Icon as={Search} size={16} className="pointer-events-none absolute left-9 top-1/2 -translate-y-1/2 text-ink/40" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value.slice(0, 60))}
            className="input !h-11 !rounded-full !pl-11 !pr-10 !text-[15px]"
            placeholder="Search the menu…"
            aria-label="Search the menu"
          />
          {query && (
            <button onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-6 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink/50 hover:bg-black/[0.04]">
              <Icon as={X} size={16} />
            </button>
          )}
        </div>
      </div>

      <nav className="sticky top-0 z-20 border-b border-black/[0.08] bg-[rgba(250,247,252,0.97)] backdrop-blur-xl" aria-label="Menu categories">
        <div ref={tabsRef} className="mx-auto flex max-w-2xl overflow-x-auto px-3 [scrollbar-width:none]">
          {menu.map((c) => (
            <a
              key={c.id}
              data-cat={c.id}
              href={`#cat-${c.id}`}
              aria-current={activeCat === c.id ? "true" : undefined}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: "smooth" });
              }}
              className={`relative flex min-h-[48px] shrink-0 items-center whitespace-nowrap px-3.5 text-[14px] tracking-[0.01em] transition-colors ${
                activeCat === c.id ? "font-medium text-brand after:absolute after:inset-x-3.5 after:bottom-0 after:h-[2px] after:rounded-full after:bg-brand" : "text-ink/50 hover:text-ink"
              }`}
            >
              {c.name}
            </a>
          ))}
        </div>
      </nav>

      <main className="mx-auto max-w-2xl px-5">
        {needle && menu.length === 0 && (
          <p className="py-12 text-center text-ink/60" role="status">
            Nothing on the menu matches &ldquo;{query.trim()}&rdquo;.
          </p>
        )}
        {menu.map((cat) => (
          <section key={cat.id} id={`cat-${cat.id}`} className="scroll-mt-14 pt-14">
            <div className="flex items-baseline justify-between gap-4 border-b border-ink/15 pb-3">
              <h2 className="font-serif text-[34px] font-medium leading-[1.05] tracking-[-0.01em] [overflow-wrap:anywhere]">{cat.name}</h2>
              <span className="num shrink-0 font-serif text-[16px] italic text-ink/45">{cat.items.length}</span>
            </div>
            <ul className="mt-2">
              {cat.items.map((item) => {
                const inCart = inCartById.get(item.id) ?? 0;
                return (
                  <li key={item.id}>
                    <button
                      disabled={!item.available}
                      onClick={() => setOpenItem(item)}
                      className={`-mx-3 block w-[calc(100%+1.5rem)] rounded-2xl px-3 py-3.5 text-left transition-colors hover:bg-brand/[0.04] active:bg-brand/[0.07] ${item.available ? "" : "cursor-default hover:!bg-transparent"}`}
                    >
                      <span className="flex items-baseline gap-3">
                        <span className={`min-w-0 font-serif text-[21px] font-medium leading-[1.2] [overflow-wrap:anywhere] ${item.available ? "" : "text-ink/40 line-through decoration-ink/25"}`}>
                          {item.name}
                          {inCart > 0 && (
                            <span className="num ml-2 inline-block -translate-y-0.5 rounded-full bg-brand px-2 py-px align-middle font-sans text-[11px] font-medium text-white" aria-label={`${inCart} in your order`}>
                              {inCart}
                            </span>
                          )}
                        </span>
                        <span aria-hidden className="mb-[5px] min-w-4 flex-1 border-b border-dotted border-ink/25" />
                        <span className="num shrink-0 text-[15px] tracking-wide">
                          {item.available ? kes(item.price) : <span className="font-serif text-[15px] italic text-ink/45">Sold out</span>}
                        </span>
                      </span>
                      {item.available && item.left != null && <span className="mt-0.5 block text-[13px] font-medium text-amber-700">Only {item.left} left</span>}
                      {item.description && <span className={`mt-1 block max-w-[36ch] text-[13.5px] leading-5 ${item.available ? "text-ink/55" : "text-ink/35"}`}>{item.description}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}

        {reviews.count > 0 && !needle && (
          <section className="pt-14" aria-label="Guest reviews">
            <h2 className="t-h2">What guests say</h2>
            <RatingLine reviews={reviews} className="!justify-start mt-2" />
            <div className="mt-4 space-y-3">
              {reviews.notes.map((r) => (
                <figure key={r.id} className="card p-4">
                  <div className="flex">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star key={i} filled={i <= r.stars} className="h-4 w-4" />
                    ))}
                  </div>
                  <blockquote className="mt-2 [overflow-wrap:anywhere] leading-relaxed text-ink/85">“{r.note}”</blockquote>
                </figure>
              ))}
            </div>
          </section>
        )}
      </main>

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 animate-bar-in px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
          <button
            onClick={() => setReviewing(true)}
            className="mx-auto flex min-h-[60px] w-full max-w-2xl flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-full bg-[#20152f] py-2 pl-2.5 pr-6 text-white shadow-[0_22px_44px_-16px_rgba(32,21,47,0.7)] ring-1 ring-white/10 transition active:scale-[.985]"
          >
            <span key={count} data-testid="cart-count" className="num flex h-11 min-w-[2.75rem] animate-bump items-center justify-center rounded-full bg-white text-[15px] font-semibold text-[#20152f]" aria-label={`${count} item${count > 1 ? "s" : ""}`}>
              {count}
            </span>
            <span className="min-w-0 flex-1 basis-[6rem] text-center font-medium tracking-[0.03em]">Place your order</span>
            <span className="num font-medium tracking-wide">{kes(cartTotal)}</span>
          </button>
        </div>
      )}

      {showPicks && !openItem && (
        <BottomSheet
          label="Recommended for you"
          onClose={() => setShowPicks(false)}
          footer={
            <button className="btn btn-ghost w-full" onClick={() => setShowPicks(false)}>
              See the full menu
            </button>
          }
        >
          <div className="px-5 pb-5 pt-2" data-testid="recommendations">
            <p className="font-serif text-[15px] italic text-brand">Treat yourself</p>
            <h2 className="t-h1 mt-0.5">Recommended for you</h2>
            <p className="mt-1 text-[14px] text-ink/55">Our most indulgent dishes today.</p>
            <ul className="mt-4 space-y-2.5">
              {picks.map((item) => (
                <li key={item.id}>
                  <button
                    className="flex w-full items-start gap-3 rounded-2xl border border-black/[0.08] bg-white p-3.5 text-left transition-colors hover:bg-brand/[0.04] active:bg-brand/[0.07]"
                    onClick={() => {
                      setShowPicks(false);
                      setOpenItem(item);
                    }}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-serif text-[20px] font-medium leading-tight [overflow-wrap:anywhere]">{item.name}</span>
                      {item.description && <span className="mt-1 line-clamp-2 block text-[13.5px] leading-5 text-ink/55">{item.description}</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="num text-[15px] font-medium tracking-wide">{kes(item.price)}</span>
                      <span className="rounded-full bg-brand px-3 py-1 text-[12px] font-medium text-white">Add</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </BottomSheet>
      )}

      {openItem && (
        <ItemSheet
          key={openItem.id}
          item={openItem}
          onClose={() => setOpenItem(null)}
          onAdd={(line) => {
            setCart((c) => [...c, line]);
            setOpenItem(null);
          }}
        />
      )}
    </div>
  );
}

function BackHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <header className="sticky top-0 z-20 border-b border-black/[0.08] bg-[rgba(250,247,252,0.97)] backdrop-blur-xl">
      <div className="mx-auto flex max-w-2xl items-center gap-1 px-3 pt-[env(safe-area-inset-top)]">
        <button onClick={onBack} aria-label="Back to menu" className="flex h-12 w-12 items-center justify-center rounded-full text-ink hover:bg-black/[0.04]">
          <Icon as={ChevronLeft} size={24} />
        </button>
        <h1 className="t-h2 py-2">{title}</h1>
      </div>
    </header>
  );
}

function QtyStepper({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
  return (
    <div className="flex items-center rounded-full border border-black/10 bg-white">
      <button
        aria-label="Decrease quantity"
        className="flex h-11 w-11 items-center justify-center rounded-l-full text-ink transition-colors hover:bg-black/[0.04] disabled:opacity-30"
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Icon as={Minus} size={18} />
      </button>
      <span className="num w-8 text-center font-semibold" aria-live="polite">
        {value}
      </span>
      <button
        aria-label="Increase quantity"
        className="flex h-11 w-11 items-center justify-center rounded-r-full text-ink transition-colors hover:bg-black/[0.04] disabled:opacity-30"
        disabled={value >= 20}
        onClick={() => onChange(value + 1)}
      >
        <Icon as={Plus} size={18} />
      </button>
    </div>
  );
}

function ItemSheet({ item, onClose, onAdd }: { item: PublicMenuItem; onClose: () => void; onAdd: (line: LocalCartLine) => void }) {
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>(() =>
    Object.fromEntries(item.options.map((o) => [o.name, defaultChoice(o.choices.filter((c) => !(o.name === item.stockOption && item.outChoices.includes(c))).length ? o.choices.filter((c) => !(o.name === item.stockOption && item.outChoices.includes(c))) : o.choices)])),
  );

  const unitPrice = item.price + item.options.reduce((sum, o) => sum + choiceSurcharge(selected[o.name] ?? ""), 0);

  return (
    <BottomSheet
      label={item.name}
      onClose={onClose}
      hero={
        <div className="relative">
          {item.imageUrl ? (
            // The whole photo (lid to pearls), centred on a soft tint, rather than a square crop that would cut the cup.
            <div className="flex justify-center bg-gradient-to-b from-blush/40 to-[var(--paper)] pt-4">
              <DrinkImage src={item.imageUrl} name={item.name} width={828} className="h-[40dvh] max-h-[440px] min-h-[220px] w-auto max-w-full" />
            </div>
          ) : (
            <DrinkImage src={item.imageUrl} name={item.name} width={828} className="aspect-[16/9] w-full" />
          )}
          <button
            onClick={onClose}
            aria-label="Back to menu"
            className="absolute left-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-ink shadow-[0_8px_20px_-8px_rgb(32_21_47/0.5)] backdrop-blur transition-colors hover:bg-white"
          >
            <Icon as={ChevronLeft} size={22} />
          </button>
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center gap-3">
          <QtyStepper value={qty} onChange={setQty} />
          <button
            className="btn-primary min-w-0 flex-1 basis-[9rem]"
            onClick={() =>
              onAdd({
                key: `${item.id}-${Date.now()}`,
                menuItemId: item.id,
                name: item.name,
                unitPrice,
                quantity: qty,
                selectedOptions: selected,
                notes: notes.trim() || undefined,
              })
            }
          >
            Add to order · <span className="num">{kes(unitPrice * qty)}</span>
          </button>
        </div>
      }
    >
      <div className="px-5 pb-6 pt-5">
        <h2 className="t-h1 [overflow-wrap:anywhere]">{item.name}</h2>
        <p className="num mt-2 text-lg font-medium tracking-wide text-brand">{kes(unitPrice)}</p>
        {item.description && <p className="mt-3 max-w-[34ch] leading-6 text-ink/60">{item.description}</p>}

        {item.options.length > 0 && <h3 className="mt-8 font-serif text-[22px] italic text-ink/80">How would you like it?</h3>}
        {item.options.map((opt) => (
          <fieldset key={opt.id} className="mt-4">
            <legend className="label">{opt.name}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={opt.name}>
              {opt.choices.map((choice) => {
                const on = selected[opt.name] === choice;
                // A flavour/choice that has run out can't be picked.
                const out = opt.name === item.stockOption && item.outChoices.includes(choice);
                return (
                  <button
                    key={choice}
                    role="radio"
                    aria-checked={on}
                    disabled={out}
                    onClick={() => setSelected((s) => ({ ...s, [opt.name]: choice }))}
                    className={`flex min-h-[46px] items-center justify-between gap-2 rounded-full border px-4 text-left text-[15px] transition-colors ${
                      out ? "cursor-not-allowed border-black/5 bg-black/[0.03] text-ink/35" : on ? "border-brand bg-brand font-medium text-white" : "border-black/10 bg-white text-ink/80 hover:bg-black/[0.03]"
                    }`}
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]"><span className={out ? "line-through" : ""}>{choice}</span>{out && <span className="ml-1.5 text-[13px]">sold out</span>}</span>
                    {on && <Icon as={Check} size={16} className="shrink-0 text-white" />}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        <label className="mt-6 block">
          <span className="label">Special requests (optional)</span>
          <textarea
            className="input"
            rows={3}
            maxLength={200}
            placeholder="e.g. extra pearls, no whipped cream"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
      </div>
    </BottomSheet>
  );
}

function CartView({
  cart,
  total,
  setCart,
  onBack,
  onConfirm,
}: {
  cart: LocalCartLine[];
  total: number;
  setCart: SetCart;
  onBack: () => void;
  onConfirm: () => Promise<string | null>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    if (cart.length === 0) onBack();
  }, [cart.length, onBack]);

  return (
    <div className="min-h-dvh pb-48">
      <BackHeader title="Your order" onBack={onBack} />
      <div className="mx-auto max-w-2xl px-5">
        <ul className="divide-y divide-black/[0.07]">
          {cart.map((line) => (
            <li key={line.key} className="flex gap-4 py-4">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p className="font-serif text-[21px] font-medium leading-[1.15]">
                  <span className="num font-sans text-[15px] text-ink/50">{line.quantity} ×</span> {line.name}
                </p>
                {Object.keys(line.selectedOptions).length > 0 && <p className="t-small mt-0.5 text-ink/60">{optionSummary(line.selectedOptions)}</p>}
                {line.notes && <p className="t-small mt-0.5 italic text-ink/60">“{line.notes}”</p>}
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <QtyStepper
                    value={line.quantity}
                    onChange={(n) => setCart((c) => c.map((l) => (l.key === line.key ? { ...l, quantity: n } : l)))}
                  />
                  <button
                    className="flex min-h-[44px] items-center text-sm font-medium text-ink/60 underline-offset-4 hover:text-ink hover:underline"
                    onClick={() => setCart((c) => c.filter((l) => l.key !== line.key))}
                  >
                    Remove
                  </button>
                </div>
              </div>
              <p className="num shrink-0 pt-0.5 text-[15px] font-medium tracking-wide">{kes(line.unitPrice * line.quantity)}</p>
            </li>
          ))}
        </ul>

        <button className="mt-2 flex min-h-[44px] items-center text-sm font-medium text-brand hover:underline" onClick={onBack}>
          + Add more items
        </button>

        <dl className="card mt-6 space-y-3 p-5">
          <div className="flex justify-between text-ink/60">
            <dt>Subtotal</dt>
            <dd className="num">{kes(total)}</dd>
          </div>
          <div className="flex items-baseline justify-between border-t border-black/[0.08] pt-3 font-serif text-[26px] font-medium">
            <dt>Total</dt>
            <dd className="num">{kes(total)}</dd>
          </div>
        </dl>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-black/[0.08] bg-[rgba(250,247,252,0.97)] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl">
        <div className="mx-auto max-w-2xl">
          {error && <p className="mb-2 rounded-lg bg-red-600/10 px-3 py-2 text-sm text-red-700 animate-fade-in">{error}</p>}
          <button
            className="btn-primary w-full"
            disabled={pending}
            onClick={async () => {
              setPending(true);
              setError(null);
              try {
                const err = await onConfirm();
                if (err) setError(err);
              } catch {
                // Offline or a dropped connection. The order may or may not have reached the kitchen;
                // tapping again is safe because the same request id returns the same order.
                setError("Couldn't reach the server — check your connection and tap again. Your order won't be placed twice.");
              } finally {
                setPending(false);
              }
            }}
          >
            {pending ? (
              <>
                <Spinner /> Sending to the kitchen…
              </>
            ) : (
              <>
                Place order · <span className="num">{kes(total)}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
