import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, Ban, Clock, Minus } from "lucide-react";
import { requireStaffPage } from "@/lib/auth";
import { getAnalytics, parseRange, RANGES, type Analytics } from "@/lib/analytics";
import { kes, tableLabel } from "@/lib/format";
import { Star } from "@/components/brand";
import { CalmScreen, Icon, PageHeader } from "@/components/ui";
import { ChartColumn } from "lucide-react";
import { ColumnChart, Heatmap, HBars, ShareBar, type Part, type Point, type Row } from "./charts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Riverside Coffee · Analytics" };

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const CATEGORY_COLORS = ["var(--viz-cat-1)", "var(--viz-cat-2)", "var(--viz-cat-3)", "var(--viz-cat-4)", "var(--viz-cat-5)"];
const shortDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-KE", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-KE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export default async function AnalyticsPage({ searchParams }: { searchParams: { range?: string } }) {
  const staff = await requireStaffPage("ADMIN", "/staff/admin/analytics");
  const key = parseRange(searchParams.range);
  const a = await getAnalytics(staff.branchId, key);
  const { range } = a;
  const previousName = range.key === "today" ? "yesterday" : `previous ${range.days} days`;
  const first = a.daily[0].date;
  const last = a.daily[a.daily.length - 1].date;
  const empty = a.totals.orders === 0 && a.totals.cancelledOrders === 0;

  return (
    <div className="viz-root">
      <PageHeader
        title="Analytics"
        description={range.days === 1 ? longDate(first) : `${longDate(first)} – ${longDate(last)} · Nairobi time`}
        actions={
          <nav className="inline-flex overflow-hidden rounded-xl border border-black/10 bg-white text-sm font-medium" aria-label="Choose a period">
            {RANGES.map((r, i) => (
              <Link
                key={r.key}
                href={`/staff/admin/analytics?range=${r.key}`}
                aria-current={r.key === range.key ? "page" : undefined}
                className={`flex min-h-[44px] items-center px-3 transition-colors sm:px-4 ${i > 0 ? "border-l border-black/10" : ""} ${
                  r.key === range.key ? "bg-brand text-white" : "text-ink/70 hover:bg-black/[0.04]"
                }`}
              >
                {r.key === "today" ? "Today" : r.key.replace("d", " days")}
              </Link>
            ))}
          </nav>
        }
      />

      {empty ? (
        <div className="card mt-6">
          <CalmScreen icon={ChartColumn} title="No paid orders in this period" fullScreen={false}>
            Charts appear once guests have paid. Try a longer period, or come back after service.
          </CalmScreen>
        </div>
      ) : (
        <>
          <Kpis a={a} previousName={previousName} />

          <Section title="Revenue by day" note="Confirmed payments only, by the day they were paid. The busiest day is highlighted.">
            <ColumnChart
              ariaLabel="Revenue by day"
              data={a.daily.map((d): Point => ({ label: longDate(d.date), axis: shortDate(d.date), value: d.revenue, sub: `${d.orders} order${d.orders === 1 ? "" : "s"}` }))}
            />
            <TableView head={["Day", "Orders", "Revenue"]} rows={a.daily.map((d) => [longDate(d.date), String(d.orders), kes(d.revenue)])} foot={["Total", String(a.totals.orders), kes(a.totals.revenue)]} />
          </Section>

          <Section title="Busiest times" note="Orders by the weekday and hour they were placed. Darker means more orders.">
            <BusiestSummary a={a} />
            <Heatmap grid={a.heatmap} ariaLabel="Orders by weekday and hour" />
            <TableView
              head={["Hour", ...WEEKDAYS.map((d) => d.slice(0, 3))]}
              rows={Array.from({ length: 24 }, (_, h) => [`${String(h).padStart(2, "0")}:00`, ...a.heatmap.map((row) => String(row[h]))])}
            />
          </Section>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Section title="Best sellers" note="By number sold." flat>
              <HBars ariaLabel="Best selling items" rows={topRows(a)} />
              <TableView head={["Item", "Category", "Sold", "Revenue"]} rows={a.allItems.map((i) => [i.name, i.category, String(i.quantity), kes(i.revenue)])} />
            </Section>
            <Section title="Sales by category" note="Share of revenue." flat>
              <Categories a={a} />
            </Section>
            <Section title="Revenue by table" note="Your busiest tables, and the takeaway counter." flat>
              <HBars
                ariaLabel="Revenue by table"
                rows={a.tables.slice(0, 8).map((t): Row => ({ label: tableLabel(t.number), value: t.revenue, valueText: kes(t.revenue), tipTitle: `${tableLabel(t.number)} · ${t.orders} order${t.orders === 1 ? "" : "s"}` }))}
              />
              <TableView head={["Table", "Orders", "Revenue"]} rows={a.tables.map((t) => [tableLabel(t.number), String(t.orders), kes(t.revenue)])} />
            </Section>
            <Section title="Guest ratings" note="Reviews left in this period." flat>
              <Ratings a={a} />
            </Section>
          </div>
        </>
      )}

      <p className="t-small mt-8 max-w-3xl text-ink/50">
        How these numbers are counted: a sale is an order whose payment the waiter confirmed (&ldquo;Print receipt&rdquo; or &ldquo;Confirm payment received&rdquo;), counted on the Nairobi day it was paid.
        Unpaid and cancelled orders are never sales. Items use the name and price saved on each order, so menu changes never alter past figures.
        Comparisons are with the {previousName}.
      </p>
    </div>
  );
}

function Section({ title, note, children, flat = false }: { title: string; note?: string; children: React.ReactNode; flat?: boolean }) {
  return (
    <section className={`card ${flat ? "" : "mt-6"} p-4 sm:p-5`}>
      <h2 className="t-h2">{title}</h2>
      {note && <p className="t-small mt-0.5 text-ink/60">{note}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Every value in the chart, as a table. */
function TableView({ head, rows, foot }: { head: string[]; rows: string[][]; foot?: string[] }) {
  return (
    <details className="group mt-4">
      <summary className="flex min-h-[44px] w-fit cursor-pointer list-none items-center text-sm font-medium text-brand underline-offset-4 hover:underline [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">View as table</span>
        <span className="hidden group-open:inline">Hide table</span>
      </summary>
      <div className="max-h-72 overflow-auto rounded-xl border border-black/[0.06]">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-white text-left text-xs uppercase tracking-wider text-ink/50">
            <tr>
              {head.map((h, i) => (
                <th key={h} className={`px-3 py-2 font-medium ${i > 0 ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06]">
            {rows.map((r, ri) => (
              <tr key={ri}>
                {r.map((c, i) => (
                  <td key={i} className={`px-3 py-1.5 ${i > 0 ? "text-right tabular-nums" : ""}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {foot && (
            <tfoot className="border-t border-black/10 font-semibold">
              <tr>
                {foot.map((c, i) => (
                  <td key={i} className={`px-3 py-2 ${i > 0 ? "text-right tabular-nums" : ""}`}>
                    {c}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </details>
  );
}

/** Up/down against the previous period. Colour = direction x whether up is good; always an arrow and words as well. */
function Delta({ now, before, previousName, upIsGood = true }: { now: number; before: number; previousName: string; upIsGood?: boolean }) {
  if (before === 0 && now === 0) return <span className="t-small text-ink/50">No sales in the {previousName} either</span>;
  if (before === 0) return <span className="t-small text-ink/60">New: nothing in the {previousName} to compare</span>;
  const pct = ((now - before) / before) * 100;
  const rounded = Math.round(pct);
  const flat = rounded === 0;
  const good = flat ? null : pct > 0 === upIsGood;
  const tone = flat ? "bg-ink/5 text-ink/70" : good ? "bg-green-600/10 text-green-800" : "bg-red-600/10 text-red-700";
  return (
    <span className={`inline-flex max-w-full flex-wrap items-center gap-x-1 rounded-2xl px-2 py-0.5 text-xs font-medium ${tone}`}>
      <Icon as={flat ? Minus : pct > 0 ? ArrowUpRight : ArrowDownRight} size={14} />
      {flat ? "No change" : `${pct > 0 ? "+" : ""}${rounded}%`}
      <span className="font-normal opacity-80">vs {previousName}</span>
    </span>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  const w = 160;
  const h = 40;
  const pts = values.map((v, i) => `${values.length === 1 ? w / 2 : (i / (values.length - 1)) * w},${h - 3 - (v / max) * (h - 8)}`);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-full max-w-[120px]" aria-hidden preserveAspectRatio="none">
      <polygon points={`0,${h} ${pts.join(" ")} ${w},${h}`} fill="var(--viz-1)" opacity="0.1" />
      <polyline points={pts.join(" ")} fill="none" stroke="var(--viz-1)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Kpis({ a, previousName }: { a: Analytics; previousName: string }) {
  const t = a.totals;
  const tile = "card min-w-0 p-3.5 sm:p-4";
  const label = "label !mb-1";
  const value = "text-[24px] font-semibold leading-8 tracking-tight sm:text-[28px] sm:leading-9";
  return (
    <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      <div className={`${tile} col-span-2`}>
        <p className={label}>Revenue</p>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div>
            {/* the one hero figure on the page: proportional digits, same typeface as everything else */}
            <p className="text-[clamp(2.25rem,8vw,3.5rem)] font-semibold leading-none tracking-tight text-brand" data-testid="kpi-revenue">
              {kes(t.revenue)}
            </p>
            <div className="mt-2">
              <Delta now={t.revenue} before={a.previous.revenue} previousName={previousName} />
            </div>
          </div>
          <Sparkline values={a.daily.map((d) => d.revenue)} />
        </div>
      </div>
      <div className={tile}>
        <p className={label}>Paid orders</p>
        <p className={value} data-testid="kpi-orders">
          {t.orders.toLocaleString("en-KE")}
        </p>
        <div className="mt-1.5">
          <Delta now={t.orders} before={a.previous.orders} previousName={previousName} />
        </div>
      </div>
      <div className={tile}>
        <p className={label}>Average order</p>
        <p className={value} data-testid="kpi-avg">
          {kes(t.avgOrder)}
        </p>
        <div className="mt-1.5">
          <Delta now={t.avgOrder} before={a.previous.avgOrder} previousName={previousName} />
        </div>
      </div>
      <div className={tile}>
        <p className={label}>Drinks sold</p>
        <p className={value} data-testid="kpi-items">
          {t.itemsSold.toLocaleString("en-KE")}
        </p>
        <div className="mt-1.5">
          <Delta now={t.itemsSold} before={a.previous.itemsSold} previousName={previousName} />
        </div>
      </div>
      <div className={tile}>
        <p className={label}>Time to pay</p>
        <p className={value} data-testid="kpi-visit">
          {t.orders ? `${Math.round(t.avgVisitMin)} min` : "–"}
        </p>
        <p className="t-small mt-1.5 flex items-center gap-1 text-ink/60">
          <Icon as={Clock} size={14} />
          {t.orders ? `Median ${Math.round(t.medianVisitMin)} min, order placed to paid` : "Order placed to paid"}
        </p>
      </div>
      <div className={tile}>
        <p className={label}>Guest rating</p>
        <p className={`${value} flex items-center gap-2`} data-testid="kpi-rating">
          {a.ratings.count ? a.ratings.average.toFixed(1) : "–"}
          {a.ratings.count > 0 && <Star filled className="h-6 w-6" />}
        </p>
        <p className="t-small mt-1.5 text-ink/60">
          {a.ratings.count} review{a.ratings.count === 1 ? "" : "s"}
        </p>
      </div>
      <div className={tile}>
        <p className={label}>Cancelled orders</p>
        <p className={value} data-testid="kpi-cancelled">
          {t.cancelledOrders}
        </p>
        <p className="t-small mt-1.5 flex items-center gap-1 text-ink/60">
          <Icon as={Ban} size={14} />
          {t.cancelledOrders ? `${kes(t.cancelledValue)} not sold` : "Nothing cancelled"}
        </p>
      </div>
    </div>
  );
}

function BusiestSummary({ a }: { a: Analytics }) {
  let best = { d: 0, h: 0, v: 0 };
  a.heatmap.forEach((row, d) => row.forEach((v, h) => v > best.v && (best = { d, h, v })));
  const perDay = a.heatmap.map((r) => r.reduce((x, y) => x + y, 0));
  const busiestDay = perDay.indexOf(Math.max(...perDay));
  if (best.v === 0) return null;
  const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return (
    <p className="mb-4 text-[15px]" data-testid="busiest-summary">
      Busiest hour: <b className="font-semibold">{WEEKDAYS[best.d]}, {hh(best.h)}–{hh((best.h + 1) % 24)}</b> ({best.v} order{best.v === 1 ? "" : "s"}). Busiest day: <b className="font-semibold">{WEEKDAYS[busiestDay]}</b> ({perDay[busiestDay]} orders).
    </p>
  );
}

function topRows(a: Analytics): Row[] {
  const items = a.topItems.slice(0, 8);
  const dup = new Set(items.map((i) => i.name).filter((n, i, arr) => arr.indexOf(n) !== i));
  return items.map((i) => ({
    label: dup.has(i.name) ? `${i.name} (${i.category})` : i.name,
    value: i.quantity,
    valueText: `${i.quantity} sold`,
    tipTitle: `${i.name} · ${i.category} · ${kes(i.revenue)}`,
  }));
}

function Categories({ a }: { a: Analytics }) {
  const top = a.categories.slice(0, 5);
  const rest = a.categories.slice(5);
  const parts: Part[] = top.map((c, i) => ({ name: c.name, value: c.revenue, color: CATEGORY_COLORS[i] }));
  if (rest.length) parts.push({ name: "Other", value: rest.reduce((s, c) => s + c.revenue, 0), color: "var(--viz-other)" });
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (total === 0) return <p className="text-ink/60">No sales yet.</p>;
  return (
    <>
      <ShareBar parts={parts} ariaLabel="Share of revenue by category" />
      <ul className="mt-4 space-y-2">
        {parts.map((p) => (
          <li key={p.name} className="flex items-center gap-3 text-sm">
            <span aria-hidden className="h-3 w-3 shrink-0 rounded-[3px]" style={{ background: p.color }} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="tabular-nums text-ink/60">{Math.round((p.value / total) * 100)}%</span>
            <span className="w-24 text-right font-medium tabular-nums">{kes(p.value)}</span>
          </li>
        ))}
      </ul>
      <TableView head={["Category", "Sold", "Revenue", "Share"]} rows={a.categories.map((c) => [c.name, String(c.quantity), kes(c.revenue), `${Math.round((c.revenue / total) * 100)}%`])} />
    </>
  );
}

function Ratings({ a }: { a: Analytics }) {
  const r = a.ratings;
  if (!r.count) return <p className="text-ink/60">No reviews in this period.</p>;
  return (
    <>
      <p className="mb-4 flex items-center gap-2 text-[28px] font-semibold leading-9 tracking-tight">
        {r.average.toFixed(1)}
        <Star filled className="h-6 w-6" />
        <span className="t-small font-normal text-ink/60">from {r.count} review{r.count === 1 ? "" : "s"}</span>
      </p>
      <HBars
        ariaLabel="Ratings"
        rows={[5, 4, 3, 2, 1].map((s): Row => ({ label: `${s} star${s === 1 ? "" : "s"}`, value: r.distribution[s - 1], valueText: String(r.distribution[s - 1]), tipTitle: `${s} star${s === 1 ? "" : "s"}` }))}
      />
      <TableView head={["Stars", "Reviews"]} rows={[5, 4, 3, 2, 1].map((s) => [`${s} star${s === 1 ? "" : "s"}`, String(r.distribution[s - 1])])} />
    </>
  );
}
