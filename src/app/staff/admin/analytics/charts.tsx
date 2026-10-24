"use client";

import { useEffect, useRef, useState } from "react";
import { kes } from "@/lib/format";

/* Charts for the analytics page, in plain HTML/CSS so they resize to any screen. Every mark has a hover/focus tooltip, and
   every value is also in the "View as table" under each chart: tooltips enhance, they never gate. */

type Tip = { x: number; y: number; title: string; value: string; keyColor?: string } | null;

function useTip() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip>(null);
  /** Show `title`/`value` above the element that raised the event (pointer or keyboard focus). */
  const show = (el: HTMLElement, title: string, value: string, keyColor?: string) => {
    const b = box.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!b) return;
    setTip({ x: r.left - b.left + r.width / 2, y: r.top - b.top, title, value, keyColor });
  };
  const hide = () => setTip(null);
  const node = tip && (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-full rounded-xl border border-black/[0.08] bg-white px-3 py-2 text-left shadow-lg"
      style={{ left: Math.min(Math.max(tip.x, 70), (box.current?.clientWidth ?? 9999) - 70), top: tip.y - 8 }}
    >
      <p className="flex items-center gap-1.5 whitespace-nowrap text-[15px] font-semibold text-ink">
        {tip.keyColor && <span aria-hidden className="inline-block h-[3px] w-3 rounded-full" style={{ background: tip.keyColor }} />}
        {tip.value}
      </p>
      <p className="t-small whitespace-nowrap text-ink/60">{tip.title}</p>
    </div>
  );
  return { box, show, hide, node };
}

/** A clean axis maximum with 4 equal steps (1, 2, 2.5, 5 x 10^k). */
function niceScale(max: number) {
  if (max <= 0) return { top: 4, step: 1 };
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw) as number;
  return { top: step * 4, step };
}
const compact = (v: number) => (v >= 1_000_000 ? `${+(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : String(v));

export type Point = { label: string; axis: string; value: number; sub?: string };

/** Columns over time (daily revenue). Thin rounded columns from one baseline, hairline gridlines, selective axis labels. */
export function ColumnChart({ data, money = true, ariaLabel, highlightMax = true }: { data: Point[]; money?: boolean; ariaLabel: string; highlightMax?: boolean }) {
  const { box, show, hide, node } = useTip();
  const max = Math.max(0, ...data.map((d) => d.value));
  const { top, step } = niceScale(max);
  const ticks = [0, 1, 2, 3, 4].map((i) => i * step);
  const maxAt = highlightMax && max > 0 ? data.findIndex((d) => d.value === max) : -1;
  // How many x-axis labels fit without touching: measured from the real width, so a phone shows fewer than a desktop.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [box]);
  const slot = Math.max(1, (width - 44) / Math.max(1, data.length));
  const every = Math.max(1, Math.ceil(64 / slot));
  const fmt = (v: number) => (money ? kes(v) : String(v));
  return (
    <div ref={box} className="relative pt-5">
      <div className="flex" role="group" aria-label={ariaLabel}>
        <div className="relative h-[220px] w-11 shrink-0 text-[11px] text-ink/50" aria-hidden>
          {ticks.map((t) => (
            <span key={t} className="absolute right-2 -translate-y-1/2 tabular-nums" style={{ bottom: `${(t / top) * 100}%` }}>
              {compact(t)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="relative h-[220px]">
            {ticks.map((t) => (
              <div key={t} aria-hidden className="absolute inset-x-0 border-t border-[color:var(--viz-grid)]" style={{ bottom: `${(t / top) * 100}%` }} />
            ))}
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {data.map((d, i) => (
                <div
                  key={i}
                  tabIndex={0}
                  role="img"
                  aria-label={`${d.label}: ${fmt(d.value)}${d.sub ? `, ${d.sub}` : ""}`}
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center outline-none"
                  onPointerEnter={(e) => show((e.currentTarget.firstElementChild as HTMLElement) ?? e.currentTarget, d.sub ? `${d.label} · ${d.sub}` : d.label, fmt(d.value), "var(--viz-1)")}
                  onPointerLeave={hide}
                  onFocus={(e) => show((e.currentTarget.firstElementChild as HTMLElement) ?? e.currentTarget, d.sub ? `${d.label} · ${d.sub}` : d.label, fmt(d.value), "var(--viz-1)")}
                  onBlur={hide}
                >
                  <div
                    className="w-full max-w-[24px] rounded-t-[4px] bg-[color:var(--viz-1)] transition-[filter] group-hover:brightness-110 group-focus-visible:ring-2 group-focus-visible:ring-[color:var(--viz-1)] group-focus-visible:ring-offset-1"
                    style={{ height: d.value > 0 ? `max(2px, ${(d.value / top) * 100}%)` : 0, opacity: maxAt === i || maxAt < 0 ? 1 : 0.55 }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="flex gap-[2px] pt-1.5 text-[11px] text-ink/50" aria-hidden>
            {data.map((d, i) => (
              <div key={i} className="relative h-4 min-w-0 flex-1">
                {(i % every === 0 || i === data.length - 1) && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{d.axis}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
      {node}
    </div>
  );
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const hourText = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** Busiest times: weekday x hour, one hue from light to dark (more orders = darker). Scrolls sideways inside its card on small screens. */
export function Heatmap({ grid, ariaLabel }: { grid: number[][]; ariaLabel: string }) {
  const { box, show, hide, node } = useTip();
  const max = Math.max(0, ...grid.flat());
  const shade = (v: number) => (v === 0 ? "rgb(0 0 0 / 0.04)" : `color-mix(in srgb, rgb(var(--brand)) ${Math.round(16 + 84 * (v / max))}%, white)`);
  return (
    <div ref={box} className="relative">
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[560px]" role="group" aria-label={ariaLabel}>
          <div className="grid gap-[2px]" style={{ gridTemplateColumns: "2.75rem repeat(24, minmax(0, 1fr))" }}>
            <span />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h} aria-hidden className="relative h-4 text-[11px] text-ink/50">
                {h % 3 === 0 && <span className="absolute left-0 whitespace-nowrap">{String(h).padStart(2, "0")}</span>}
              </span>
            ))}
            {grid.map((row, d) => (
              <div key={d} className="contents">
                <span aria-hidden className="flex items-center text-[12px] text-ink/60">
                  {WEEKDAYS[d].slice(0, 3)}
                </span>
                {row.map((v, h) => (
                  <div
                    key={h}
                    tabIndex={0}
                    role="img"
                    aria-label={`${WEEKDAYS[d]} ${hourText(h)}: ${v} order${v === 1 ? "" : "s"}`}
                    className="h-[22px] rounded-[3px] outline-none transition-[filter] hover:brightness-95 focus-visible:ring-2 focus-visible:ring-[color:var(--viz-1)]"
                    style={{ background: shade(v) }}
                    onPointerEnter={(e) => show(e.currentTarget, `${WEEKDAYS[d]}, ${hourText(h)}–${hourText((h + 1) % 24)}`, `${v} order${v === 1 ? "" : "s"}`, "var(--viz-1)")}
                    onPointerLeave={hide}
                    onFocus={(e) => show(e.currentTarget, `${WEEKDAYS[d]}, ${hourText(h)}–${hourText((h + 1) % 24)}`, `${v} order${v === 1 ? "" : "s"}`, "var(--viz-1)")}
                    onBlur={hide}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="t-small mt-1 text-ink/50 sm:hidden">Swipe sideways to see every hour.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-ink/60" aria-hidden>
        Fewer
        <span className="h-2.5 w-32 rounded-full" style={{ background: "linear-gradient(90deg, color-mix(in srgb, rgb(var(--brand)) 16%, white), rgb(var(--brand)))" }} />
        More orders{max > 0 ? ` (up to ${max} in one hour)` : ""}
      </div>
      {node}
    </div>
  );
}

export type Row = { label: string; sub?: string; value: number; valueText: string; tipTitle?: string };

/** Ranked bars: one series, one colour for every bar (the length already shows the value), value at the tip. */
export function HBars({ rows, ariaLabel, color = "var(--viz-1)" }: { rows: Row[]; ariaLabel: string; color?: string }) {
  const { box, show, hide, node } = useTip();
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div ref={box} className="relative" role="group" aria-label={ariaLabel}>
      <ul className="space-y-2.5">
        {rows.map((r, i) => (
          <li
            key={i}
            tabIndex={0}
            role="img"
            aria-label={`${r.label}: ${r.valueText}${r.sub ? `, ${r.sub}` : ""}`}
            className="group grid grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)_auto] items-center gap-x-3 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--viz-1)] sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto]"
            onPointerEnter={(e) => show(e.currentTarget.querySelector<HTMLElement>("[data-bar]")!, r.tipTitle ?? r.label, r.valueText, color)}
            onPointerLeave={hide}
            onFocus={(e) => show(e.currentTarget.querySelector<HTMLElement>("[data-bar]")!, r.tipTitle ?? r.label, r.valueText, color)}
            onBlur={hide}
          >
            <span className="min-w-0 truncate text-sm text-ink">{r.label}</span>
            <span className="h-3" data-bar>
              <span className="block h-full rounded-r-[4px] transition-[filter] group-hover:brightness-110" style={{ width: r.value > 0 ? `${Math.max(1.5, (r.value / max) * 100)}%` : 0, background: color }} />
            </span>
            <span className="text-sm font-medium tabular-nums text-ink">{r.valueText}</span>
          </li>
        ))}
      </ul>
      {node}
    </div>
  );
}

export type Part = { name: string; value: number; color: string };

/** Part-to-whole as ONE stacked bar (never a donut): 2px gaps, a legend with the amounts, tooltips per segment. */
export function ShareBar({ parts, ariaLabel }: { parts: Part[]; ariaLabel: string }) {
  const { box, show, hide, node } = useTip();
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div ref={box} className="relative" role="group" aria-label={ariaLabel}>
      <div className="flex h-5 gap-[2px] overflow-hidden rounded-[6px]">
        {parts.map((p) => (
          <div
            key={p.name}
            tabIndex={0}
            role="img"
            aria-label={`${p.name}: ${kes(p.value)} (${Math.round((p.value / total) * 100)}%)`}
            className="h-full outline-none transition-[filter] hover:brightness-110 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink"
            style={{ width: `${(p.value / total) * 100}%`, background: p.color }}
            onPointerEnter={(e) => show(e.currentTarget, `${p.name} · ${Math.round((p.value / total) * 100)}%`, kes(p.value), p.color)}
            onPointerLeave={hide}
            onFocus={(e) => show(e.currentTarget, `${p.name} · ${Math.round((p.value / total) * 100)}%`, kes(p.value), p.color)}
            onBlur={hide}
          />
        ))}
      </div>
      {node}
    </div>
  );
}
