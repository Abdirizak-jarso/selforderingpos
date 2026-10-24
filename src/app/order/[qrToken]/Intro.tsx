"use client";

import { useState } from "react";
import { ArrowRight, Star as StarIcon } from "lucide-react";
import type { GuestReviews, PublicRestaurant } from "@/lib/public";
import { Logo, Star, Wordmark } from "@/components/brand";
import { BottomSheet } from "@/components/sheet";

/**
 * The first thing a guest sees after scanning: the shop front slowly coming alive, the restaurant's name, a quote and two
 * buttons: start ordering (fades into the menu) and what guests say. Honours reduced motion (no slow zoom).
 */
export function Intro({
  restaurant,
  reviews,
  tableNumber,
  onStart,
}: {
  restaurant: PublicRestaurant;
  reviews: GuestReviews;
  tableNumber: number;
  onStart: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const [showReviews, setShowReviews] = useState(false);

  const start = () => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onStart, 420);
  };

  const rise = (delayMs: number) => ({ animation: `intro-rise .9s cubic-bezier(.2,.7,.2,1) ${delayMs}ms both` });

  return (
    <main
      data-testid="intro"
      className={`fixed inset-0 z-40 overflow-hidden bg-[#0d0912] text-white transition-opacity duration-[420ms] ease-out ${leaving ? "opacity-0" : "opacity-100"}`}
    >
      {/* The shop front, brought to life: a slow push-in on the photo, lantern and lamp glows that breathe, and a sweep of light across the sign. */}
      <div aria-hidden className="absolute inset-x-0 top-0 h-[66%] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_82%,transparent)]">
        <img
          src="/media/riversidecoffee-intro.jpg"
          alt=""
          className="h-full w-full object-cover object-[50%_30%] brightness-[1.08] contrast-[1.05]"
          style={{ animation: "intro-drift 22s ease-in-out infinite alternate" }}
          fetchPriority="high"
        />
        {[
          { left: "9%", top: "29%", size: 150, delay: "0s" },
          { left: "91%", top: "29%", size: 150, delay: "1.3s" },
          { left: "26%", top: "36%", size: 190, delay: "2.1s" },
          { left: "74%", top: "40%", size: 170, delay: "0.7s" },
        ].map((g, i) => (
          <span
            key={i}
            className="absolute rounded-full mix-blend-screen"
            style={{
              left: g.left,
              top: g.top,
              width: g.size,
              height: g.size,
              transform: "translate(-50%,-50%)",
              background: "radial-gradient(closest-side, rgba(255,190,90,.55), rgba(255,160,60,0))",
              animation: `intro-glow ${4.2 + i * 0.7}s ease-in-out ${g.delay} infinite`,
            }}
          />
        ))}
        <span
          className="absolute inset-y-0 w-1/3 mix-blend-soft-light"
          style={{
            background: "linear-gradient(100deg, transparent 0%, rgba(255,255,255,.55) 50%, transparent 100%)",
            animation: "intro-sweep 7s ease-in-out 1.2s infinite",
          }}
        />
      </div>

      {/* Light at the top for the name, a deep brand-tinted pool at the bottom for the words and the button. */}
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_bottom,rgba(13,9,18,.5)_0%,rgba(13,9,18,0)_18%,rgba(13,9,18,0)_46%,rgba(13,9,18,.9)_66%,rgba(13,9,18,.97)_100%)]" />
      <div aria-hidden className="absolute inset-0 shadow-[inset_0_0_100px_rgba(0,0,0,.3)]" />

      <header className="absolute inset-x-0 top-0 flex items-center justify-between px-6 pt-[max(1.75rem,calc(env(safe-area-inset-top)+0.5rem))]" style={rise(100)}>
        <Logo src={restaurant.logoUrl} name={restaurant.name} size={34} />
        <span className="num text-[11px] font-medium uppercase tracking-[0.32em] text-white/80">Table {tableNumber}</span>
      </header>

      <section className="absolute inset-x-0 bottom-0 px-7 pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-md">
          <p className="text-[11px] font-medium uppercase tracking-[0.36em] text-white/70" style={rise(350)}>
            Specialty Coffee · Riverside
          </p>
          <h1 className="mt-3" style={rise(500)}>
            <Wordmark name={restaurant.name} className="block text-[44px] font-medium leading-none tracking-[0.3em] text-white" />
          </h1>
          <span aria-hidden className="mt-6 block h-px origin-left bg-white/50" style={{ animation: "intro-line 1.2s cubic-bezier(.2,.7,.2,1) 800ms both" }} />
          <blockquote className="mt-5 [@media(max-height:700px)]:hidden" style={rise(900)}>
            <p className="font-serif text-[19px] italic leading-[1.45] text-white/95">“Every cup has a story, and every guest becomes part of ours.”</p>
            <footer className="mt-1.5 text-[12px] font-light tracking-[0.04em] text-white/60">Some stories live in between the lines.</footer>
          </blockquote>

          <div className="mt-7 space-y-3" style={rise(1100)}>
            <button
              type="button"
              onClick={start}
              className="group flex h-14 w-full items-center justify-between rounded-full bg-white pl-7 pr-1.5 text-[15px] font-medium tracking-[0.06em] text-ink shadow-[0_10px_40px_-10px_rgba(0,0,0,.6)] transition active:scale-[.985] hover:brightness-95"
            >
              Start self order
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand text-white transition-transform duration-300 group-hover:translate-x-0.5">
                <ArrowRight className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden />
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowReviews(true)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-white/35 bg-white/[0.1] text-[14px] font-medium tracking-[0.08em] text-white backdrop-blur-md transition active:scale-[.985] hover:bg-white/[0.18]"
            >
              <StarIcon className="h-4 w-4" strokeWidth={1.5} aria-hidden />
              Reviews{reviews.count > 0 && <span className="num text-white/70">· {reviews.average.toFixed(1)}</span>}
            </button>
          </div>
        </div>
      </section>

      {showReviews && (
        <BottomSheet label="Guest reviews" onClose={() => setShowReviews(false)}>
          <div className="px-5 pb-8 pt-3 text-ink">
            <h2 className="t-h2">What guests say</h2>
            {reviews.count === 0 ? (
              <p className="mt-2 text-ink/60">No reviews yet. Order something and be the first to tell us how it was.</p>
            ) : (
              <>
                <div className="mt-5 flex items-center gap-6">
                  <div className="text-center">
                    <p className="num font-serif text-[56px] font-medium leading-none">{reviews.average.toFixed(1)}</p>
                    <span className="mt-2 flex justify-center" aria-label={`${reviews.average.toFixed(1)} out of 5 stars`}>
                      {[1, 2, 3, 4, 5].map((i) => (
                        <Star key={i} filled={i <= Math.round(reviews.average)} className="h-4 w-4" />
                      ))}
                    </span>
                    <p className="mt-1 text-[12px] text-ink/50">
                      {reviews.count} rating{reviews.count === 1 ? "" : "s"}
                    </p>
                  </div>
                  <ul className="min-w-0 flex-1 space-y-1.5" aria-label="Ratings breakdown">
                    {[5, 4, 3, 2, 1].map((n) => (
                      <li key={n} className="flex items-center gap-2 text-[12px] text-ink/60">
                        <span className="num w-3 text-right">{n}</span>
                        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/10">
                          <span className="block h-full rounded-full bg-brand" style={{ width: `${(reviews.breakdown[n - 1] / reviews.count) * 100}%` }} />
                        </span>
                        <span className="num w-5 text-right">{reviews.breakdown[n - 1]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                {reviews.notes.length > 0 ? (
                  <div className="mt-6 space-y-3">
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
                ) : (
                  <p className="mt-6 text-[13px] leading-5 text-ink/50">Written comments appear here once our team has read and shared them.</p>
                )}
              </>
            )}
            <button type="button" onClick={start} className="btn-primary mt-6 w-full">
              Start self order
            </button>
          </div>
        </BottomSheet>
      )}
    </main>
  );
}
