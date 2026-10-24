"use client";

import { useState, useTransition } from "react";
import { Check, ChevronDown, Copy, QrCode } from "lucide-react";
import type { OrderStatus } from "@prisma/client";
import type { GuestReviews, PublicOrder, PublicRestaurant } from "@/lib/public";
import { Star } from "@/components/brand";
import { CalmScreen, Icon, Spinner, SuccessCheck } from "@/components/ui";
import { kes, optionSummary } from "@/lib/format";
import { paymentLines, type PaymentInfo } from "@/lib/payment";
import { claimPayment, saveMpesaName, submitReview } from "./actions";

/** Average rating as stars + number; nothing until the first guest has rated. */
export function RatingLine({ reviews, className = "" }: { reviews: GuestReviews; className?: string }) {
  if (reviews.count === 0) return null;
  return (
    <div className={`flex flex-wrap items-center justify-center gap-x-2 gap-y-1 ${className}`} data-testid="rating-line">
      <span className="flex" aria-label={`${reviews.average.toFixed(1)} out of 5 stars`}>
        {[1, 2, 3, 4, 5].map((i) => (
          <Star key={i} filled={i <= Math.round(reviews.average)} className="h-4 w-4" />
        ))}
      </span>
      <span className="num text-sm font-semibold">{reviews.average.toFixed(1)}</span>
      <span className="text-[13px] text-ink/50">
        from {reviews.count} guest rating{reviews.count === 1 ? "" : "s"}
      </span>
    </div>
  );
}

export function InvalidCodeScreen({ restaurant }: { restaurant: PublicRestaurant }) {
  void restaurant;
  return (
    <CalmScreen icon={QrCode} title="This QR code is no longer valid">
      The code at your table has been replaced. Please scan the code on your table again, or ask a waiter for help.
    </CalmScreen>
  );
}

const STEPS: { status: OrderStatus; label: string; headline: string; blurb: string }[] = [
  { status: "PLACED", label: "Order received", headline: "Order received", blurb: "The kitchen has your order and will start on it shortly." },
  { status: "PREPARING", label: "Preparing", headline: "Your order is being prepared", blurb: "Our baristas are making your drinks." },
  { status: "READY", label: "Ready", headline: "Your order is ready", blurb: "A waiter is bringing it over." },
  { status: "SERVED", label: "Served", headline: "Enjoy your drinks", blurb: "Your waiter will bring the bill when you're ready." },
  { status: "AWAITING_PAYMENT", label: "Payment", headline: "Time to pay", blurb: "" },
];

/** The progress list the guest follows: received, being prepared, ready, served. Paying and the review live
 *  at the bottom of the screen, not in the list, so a bill waiting to be paid still shows as "Served". */
const TIMELINE: { label: string; statuses: OrderStatus[] }[] = [
  { label: "Order received", statuses: ["PLACED"] },
  { label: "Preparing", statuses: ["PREPARING"] },
  { label: "Ready", statuses: ["READY"] },
  { label: "Served", statuses: ["SERVED", "AWAITING_PAYMENT", "PAID"] },
];
const timelineIndex = (status: OrderStatus) => Math.max(0, TIMELINE.findIndex((t) => t.statuses.includes(status)));

export function StatusScreen({
  qrToken,
  order,
  orders,
  tableNumber,
  restaurant,
  onOrderMore,
}: {
  qrToken: string;
  /** The newest order: the timeline follows this one. */
  order: PublicOrder;
  /** Every order at the table, newest first (other phones at the table add to it). */
  orders: PublicOrder[];
  tableNumber: number;
  restaurant: PublicRestaurant;
  /** Back to the menu to order something else. */
  onOrderMore: () => void;
}) {
  const all = orders.length > 0 ? orders : [order];
  const oldestFirst = [...all].reverse();
  const total = all.reduce((n, o) => n + o.total, 0);
  const current = Math.max(0, STEPS.findIndex((s) => s.status === order.status)); // which headline to show
  const stepNow = timelineIndex(order.status);
  return (
    <main className="mx-auto min-h-dvh max-w-md animate-fade-in px-6 pb-12 pt-12">
      {order.status === "PLACED" && (
        <div className="mb-6">
          <SuccessCheck />
        </div>
      )}
      <p className="num text-[13px] tracking-[0.04em] text-ink/50">Table {tableNumber}</p>
      <h1 className="t-display mt-1">{STEPS[current].headline}</h1>
      <p className="mt-3 max-w-[30ch] leading-6 text-ink/60">{STEPS[current].blurb}</p>

      <ol className="mt-10" aria-label="Order progress">
        {TIMELINE.map((step, i) => {
          const done = i < stepNow;
          const active = i === stepNow;
          return (
            <li key={step.label} className="relative flex gap-4 pb-6 last:pb-0" aria-current={active ? "step" : undefined}>
              {i < TIMELINE.length - 1 && (
                // the line to the next step fills in smoothly when this step is done
                <span aria-hidden className="absolute left-[5px] top-[1.25rem] h-[calc(100%-0.75rem)] w-px bg-ink/20">
                  <span data-testid="timeline-fill" className={`block h-full w-full origin-top bg-brand transition-transform duration-500 ease-out ${done ? "scale-y-100" : "scale-y-0"}`} />
                </span>
              )}
              <span className="relative flex h-6 w-3 shrink-0 items-center justify-center">
                {active && <span aria-hidden className="absolute h-5 w-5 animate-ping rounded-full border-2 border-brand/40" />}
                <span
                  key={active ? `now-${step.label}` : step.label}
                  data-testid={active ? "timeline-dot-active" : undefined}
                  className={`relative h-3 w-3 rounded-full transition-colors duration-300 ${active ? "animate-dot-pop" : ""} ${done || active ? "bg-brand" : "bg-ink/20"}`}
                />
              </span>
              <span className={`font-serif text-[20px] leading-6 ${active ? "font-semibold" : done ? "text-ink" : "text-ink/40"}`}>{step.label}</span>
            </li>
          );
        })}
      </ol>

      <div className="mt-10 space-y-3">
        {oldestFirst.map((o, i) => (
          <OrderSummary key={o.id} order={o} title={oldestFirst.length > 1 ? `Order ${i + 1}` : "Your order"} showStatus={oldestFirst.length > 1} />
        ))}
        {oldestFirst.length > 1 && (
          <p className="flex justify-between px-1 font-medium">
            <span>Total so far</span>
            <span className="num font-semibold">{kes(total)}</span>
          </p>
        )}
      </div>

      <button className="btn-primary mt-4 w-full" onClick={onOrderMore}>
        Order more
      </button>

      <PayCard
        qrToken={qrToken}
        orderId={order.id}
        savedName={all.find((o) => o.mpesaName)?.mpesaName ?? ""}
        total={total}
        payment={{ paybill: restaurant.paybillNumber, account: restaurant.paybillAccount, till: restaurant.tillNumber }}
        accountName={restaurant.paybillAccountName}
        className="mt-4"
      />

      <ReviewSection qrToken={qrToken} order={order} restaurantName={restaurant.name} className="mt-12" />
    </main>
  );
}

/**
 * The rating and note a guest has typed so far, kept per order. The review form shows twice (at the bottom of the order
 * screen, then as its own screen once payment is confirmed); when the waiter confirms payment while a guest is mid-review,
 * the screen swaps, and this keeps what they typed instead of resetting the stars.
 */
const reviewDrafts = new Map<string, { stars: number; note: string }>();
function useReviewDraft(orderId: string) {
  const [draft, setDraft] = useState(() => reviewDrafts.get(orderId) ?? { stars: 0, note: "" });
  const update = (patch: Partial<{ stars: number; note: string }>) =>
    setDraft((d) => {
      const next = { ...d, ...patch };
      reviewDrafts.set(orderId, next);
      return next;
    });
  return { stars: draft.stars, note: draft.note, setStars: (stars: number) => update({ stars }), setNote: (note: string) => update({ note }) };
}

/** The last thing on the order screen: rate the visit and leave a note, then a thank-you in its place. */
function ReviewSection({ qrToken, order, restaurantName, className = "" }: { qrToken: string; order: PublicOrder; restaurantName: string; className?: string }) {
  const { stars, note, setStars, setNote } = useReviewDraft(order.id);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();

  if (order.reviewed || sent) {
    return (
      <section className={`text-center ${className}`} aria-label="Thank you" data-testid="thank-you">
        <span aria-hidden className="mx-auto block h-px w-12 bg-ink/20" />
        <h2 className="t-h1 mt-8">Maraming salamat</h2>
        <p className="mx-auto mt-3 max-w-[30ch] leading-6 text-ink/60">
          Thank you for visiting {restaurantName}. We hope every sip was sweet, and we can&apos;t wait to see you again.
        </p>
      </section>
    );
  }

  return (
    <section className={className} aria-label="Review your visit">
      <h2 className="t-h2">How was everything?</h2>
      <p className="mt-1 text-ink/60">Rate your visit. It takes a few seconds.</p>
      <div className="mt-4 flex flex-wrap gap-1" role="radiogroup" aria-label="Star rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            onClick={() => setStars(n)}
            className="flex h-12 w-12 items-center justify-center rounded-full transition-transform active:scale-90"
          >
            <Star filled={n <= stars} className="h-9 w-9" />
          </button>
        ))}
      </div>
      <label className="mt-5 block">
        <span className="label">Add a note (optional)</span>
        <textarea
          className="input resize-none"
          rows={3}
          maxLength={1000}
          placeholder="Tell us what you loved, or what we could do better…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <p className="t-small mt-2 text-ink/50">Your star rating is shown publicly. Notes are read by our team before they&apos;re ever shared.</p>
      {error && <p className="mt-3 rounded-lg bg-red-600/10 px-3 py-2 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        className="btn-primary mt-5 w-full"
        disabled={stars === 0 || pending}
        onClick={() =>
          start(async () => {
            setError(null);
            const res = await submitReview(qrToken, order.id, stars, note);
            if (!res.ok) setError(res.error);
            else setSent(true);
          })
        }
      >
        {pending ? (
          <>
            <Spinner /> Sending…
          </>
        ) : (
          "Send review"
        )}
      </button>
    </section>
  );
}

/** How to pay by M-Pesa, shown while the order is open so guests can pay from their phone any time. */
function PayCard({
  qrToken,
  orderId,
  savedName,
  total,
  payment,
  accountName,
  className = "",
}: {
  qrToken: string;
  orderId: string;
  /** The name already sent for this visit (so it survives a reload and shows on a friend's phone). */
  savedName: string;
  total: number;
  payment: PaymentInfo;
  /** Name registered on the Paybill, so the guest can check it on the M-Pesa confirmation screen. */
  accountName?: string | null;
  className?: string;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const [name, setName] = useState(savedName);
  const [sentName, setSentName] = useState(savedName);
  const [nameError, setNameError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const lines = paymentLines(payment);
  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    } catch {
      // Clipboard can be unavailable; the number is selectable as a fallback.
    }
  };
  return (
    <section className={`card p-4 ${className}`} aria-label="How to pay">
      <p className="label">Pay with M-Pesa</p>
      <p className="t-small mt-0.5 text-ink/60">
        Amount <b className="num text-ink">{kes(total)}</b>
      </p>
      <div className={lines.length ? "mt-3 space-y-3" : "hidden"}>
        {lines.map((l) => (
          <div key={l.key}>
            <p className="label">{l.key === "paybill" ? "Paybill number" : l.key === "account" ? "Account number" : "Till number"}</p>
            <div className="flex items-center gap-3">
              <p className="num min-w-0 flex-1 select-all break-all text-[26px] font-semibold leading-9 tracking-wider text-brand">{l.value}</p>
              <button
                className="btn-ghost btn-sm !h-11 !px-3"
                onClick={() => copy(l.key, l.value)}
                aria-label={copied === l.key ? `${l.label} number copied` : `Copy ${l.label.toLowerCase()} number`}
              >
                <Icon as={copied === l.key ? Check : Copy} size={16} />
                {copied === l.key ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        ))}
        {payment.paybill && accountName && (
          <div>
            <p className="label">Account name</p>
            <p className="text-[17px] font-semibold">{accountName}</p>
          </div>
        )}
      </div>

      <form
        className={lines.length ? "mt-4 border-t border-black/[0.06] pt-4" : "mt-3"}
        onSubmit={(e) => {
          e.preventDefault();
          startSaving(async () => {
            setNameError(null);
            const res = await saveMpesaName(qrToken, orderId, name);
            if (res.ok) setSentName(name.replace(/\s+/g, " ").trim());
            else setNameError(res.error);
          });
        }}
      >
        <label htmlFor="mpesa-name" className="label">
          Your M-Pesa name
        </label>
        <div className="flex items-center gap-2">
          <input
            id="mpesa-name"
            className="input min-w-0 flex-1"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            autoComplete="name"
            placeholder="Enter the name displayed on M-Pesa"
          />
          <button type="submit" className="btn-primary btn-sm !h-11 shrink-0" disabled={saving || name.trim().length < 2 || name.replace(/\s+/g, " ").trim() === sentName}>
            {saving ? <Spinner /> : "Send"}
          </button>
        </div>
        <p className="t-small mt-1.5 text-ink/50">
          {sentName && !nameError ? (
            <>
              <Icon as={Check} size={14} className="mr-1 inline align-[-2px] text-brand" />
              Sent to your waiter: <b className="font-medium text-ink/70">{sentName}</b>
            </>
          ) : (
            "The name on your M-Pesa confirmation message, so the waiter can find your payment."
          )}
        </p>
        {nameError && <p className="mt-2 rounded-lg bg-red-600/10 px-3 py-2 text-sm text-red-700">{nameError}</p>}
      </form>
    </section>
  );
}

/** Collapsible summary of what was ordered. */
function OrderSummary({ order, title = "Your order", showStatus = false, className = "", defaultOpen = false }: { order: PublicOrder; title?: string; showStatus?: boolean; className?: string; defaultOpen?: boolean }) {
  const count = order.items.reduce((n, i) => n + i.quantity, 0);
  return (
    <details className={`card group ${className}`} open={defaultOpen}>
      <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 font-medium">
          {title} <span className="num text-ink/50">· {count} item{count === 1 ? "" : "s"}</span>
          {showStatus && <span className="t-small block font-normal text-ink/60">{TIMELINE[timelineIndex(order.status)].label}</span>}
        </span>
        <span className="num font-semibold">{kes(order.total)}</span>
        <Icon as={ChevronDown} size={18} className="shrink-0 text-ink/50 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="divide-y divide-black/[0.06] border-t border-black/[0.06] px-4">
        {order.items.map((i) => (
          <li key={i.id} className="flex justify-between gap-3 py-3 text-left text-sm">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="font-medium">
                <span className="num">{i.quantity}</span> × {i.name}
              </p>
              {Object.keys(i.selectedOptions).length > 0 && <p className="t-small text-ink/60">{optionSummary(i.selectedOptions)}</p>}
              {i.notes && <p className="t-small italic text-ink/60">“{i.notes}”</p>}
            </div>
            <span className="num shrink-0 text-ink/70">{kes(i.unitPrice * i.quantity)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function PaymentScreen({
  qrToken,
  order,
  restaurant,
  payment,
  onClaimed,
}: {
  qrToken: string;
  order: PublicOrder;
  restaurant: PublicRestaurant;
  /** Live value from the poll, so a Paybill or till changed by admin shows up without reloading. */
  payment: PaymentInfo;
  onClaimed: () => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const lines = paymentLines(payment);

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    } catch {
      // Clipboard can be unavailable (older browsers, http); the number is selectable as a fallback.
    }
  };
  const amount = order.total.toLocaleString("en-KE");
  const value = (key: string) => lines.find((l) => l.key === key)?.value ?? "—";

  return (
    <main className="mx-auto min-h-dvh max-w-md px-6 pb-12 pt-12">
      <h1 className="t-display">Time to pay</h1>
      <p className="mt-1 text-ink/60">Pay with M-Pesa, then tap &ldquo;I&apos;ve paid&rdquo;.</p>

      <section className="card mt-6 p-5">
        <p className="label">Amount to pay</p>
        <p className="t-display num">{kes(order.total)}</p>

        <div className="mt-6 space-y-5 border-t border-black/[0.06] pt-5">
          {lines.length === 0 && <p className="text-ink/60">Ask your waiter how to pay.</p>}
          {lines.map((l) => (
            <div key={l.key}>
              <p className="label">{l.key === "paybill" ? "M-Pesa Paybill number" : l.key === "account" ? "Account number" : "M-Pesa till number"}</p>
              <div className="flex items-center gap-3">
                <p className="num min-w-0 flex-1 select-all break-all text-[32px] font-semibold leading-10 tracking-wider text-brand">{l.value}</p>
                <button
                  className="btn-ghost btn-sm !h-11 !px-3"
                  onClick={() => copy(l.key, l.value)}
                  aria-label={copied === l.key ? `${l.label} number copied` : `Copy ${l.label.toLowerCase()} number`}
                >
                  <Icon as={copied === l.key ? Check : Copy} size={16} />
                  {copied === l.key ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          ))}
          {payment.paybill && restaurant.paybillAccountName && (
            <div>
              <p className="label">Account name</p>
              <p className="text-[19px] font-semibold">{restaurant.paybillAccountName}</p>
            </div>
          )}
          <p className="t-small text-ink/60">{restaurant.name}</p>
        </div>

        {lines.length > 0 && (
          <ol className="mt-5 space-y-1.5 text-sm text-ink/70">
            <li>1. Open M-Pesa → Lipa na M-Pesa</li>
            {payment.paybill ? (
              <>
                <li>2. Pay Bill</li>
                <li>
                  3. Business number <b className="num">{value("paybill")}</b>
                  {payment.account && (
                    <>
                      , account number <b className="num">{value("account")}</b>
                    </>
                  )}
                  , amount <b className="num">{amount}</b>
                </li>
              </>
            ) : (
              <>
                <li>2. Buy Goods and Services</li>
                <li>
                  3. Till <b className="num">{value("till")}</b>, amount <b className="num">{amount}</b>
                </li>
              </>
            )}
          </ol>
        )}
      </section>

      <div className="mt-6">
        {order.paymentClaimed ? (
          <div className="card flex flex-col items-center gap-2 p-5 text-center animate-fade-in">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand/50" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand" />
            </span>
            <p className="font-medium">Thanks! Your waiter is confirming your payment.</p>
            <p className="text-sm text-ink/60">This page will update automatically.</p>
          </div>
        ) : (
          <>
            <button
              className="btn-primary w-full"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const res = await claimPayment(qrToken, order.id);
                  if (!res.ok) setError(res.error);
                  onClaimed();
                })
              }
            >
              {pending ? (
                <>
                  <Spinner /> Sending…
                </>
              ) : (
                "I've paid"
              )}
            </button>
            <p className="t-small mt-2 text-center text-ink/50">Tap after you&apos;ve received your M-Pesa confirmation SMS.</p>
            {error && <p className="mt-3 rounded-lg bg-red-600/10 px-3 py-2 text-center text-sm text-red-700">{error}</p>}
          </>
        )}
      </div>

      <OrderSummary order={order} className="mt-6" />
    </main>
  );
}

export function ReviewScreen({
  qrToken,
  order,
  onDone,
  onSkip,
}: {
  qrToken: string;
  order: PublicOrder;
  onDone: () => void;
  onSkip: () => void;
}) {
  const { stars, note, setStars, setNote } = useReviewDraft(order.id);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center px-5 pb-10 pt-12 text-center">
      <p className="badge bg-green-600/10 text-green-800">Payment confirmed</p>
      <h1 className="t-h1 mt-6">How was everything?</h1>
      <p className="mt-1 text-ink/60">Tap a star to rate your visit.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-1" role="radiogroup" aria-label="Star rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} star${n > 1 ? "s" : ""}`}
            onClick={() => setStars(n)}
            className="flex h-12 w-12 items-center justify-center rounded-xl transition-transform active:scale-90"
          >
            <Star filled={n <= stars} className="h-9 w-9" />
          </button>
        ))}
      </div>
      <label className="mt-8 w-full text-left">
        <span className="label">Add a note (optional)</span>
        <textarea
          className="input resize-none"
          rows={4}
          maxLength={1000}
          placeholder="Tell us what you loved, or what we could do better…"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <p className="t-small mt-2 w-full text-left text-ink/50">
        Your star rating is shown publicly. Notes are read by our team before they&apos;re ever shared.
      </p>
      {error && <p className="mt-3 w-full rounded-lg bg-red-600/10 px-3 py-2 text-sm text-red-700">{error}</p>}
      <button
        className="btn-primary mt-6 w-full"
        disabled={stars === 0 || pending}
        onClick={() =>
          start(async () => {
            const res = await submitReview(qrToken, order.id, stars, note);
            if (!res.ok) setError(res.error);
            else onDone();
          })
        }
      >
        {pending ? (
          <>
            <Spinner /> Sending…
          </>
        ) : (
          "Submit review"
        )}
      </button>
      <button className="mt-2 flex min-h-[44px] items-center px-4 text-sm font-medium text-ink/60 underline-offset-4 hover:text-ink hover:underline" onClick={onSkip}>
        Skip
      </button>
    </main>
  );
}

export function ThanksScreen({ restaurant, onDone }: { restaurant: PublicRestaurant; onDone: () => void }) {
  return (
    <CalmScreen
      icon={Check}
      title="Thank you"
      action={
        <button className="btn-ghost w-full" onClick={onDone}>
          Start a new order
        </button>
      }
    >
      We hope to see you again soon at {restaurant.name}.
    </CalmScreen>
  );
}
