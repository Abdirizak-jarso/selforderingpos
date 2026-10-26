import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { kes, timeOf, todayRange, TIMEZONE } from "@/lib/format";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Icon, PageHeader } from "@/components/ui";
import { AutoRefresh } from "./ui";

export const dynamic = "force-dynamic";

/** `?date=YYYY-MM-DD` shows a previous day; defaults to today (Nairobi time). */
function dayRange(date?: string) {
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const start = new Date(`${date}T00:00:00+03:00`);
    if (!Number.isNaN(start.getTime())) return { start, end: new Date(start.getTime() + 24 * 3600_000) };
  }
  return todayRange();
}

const ymd = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TIMEZONE });

export default async function SalesPage({ searchParams }: { searchParams: { date?: string } }) {
  const staff = await requireStaffPage("ADMIN", "/staff/admin");
  const { start, end } = dayRange(searchParams.date);
  const isToday = ymd(start) === ymd(new Date());

  const orders = await prisma.order.findMany({
    where: { status: "PAID", paidAt: { gte: start, lt: end }, table: { branchId: staff.branchId } },
    orderBy: { paidAt: "asc" },
    include: { table: { select: { number: true } }, items: { select: { quantity: true, name: true } } },
  });

  let running = 0;
  const rows = orders.map((o) => ({ ...o, running: (running += o.total) }));
  const cups = orders.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0);
  const prev = ymd(new Date(start.getTime() - 12 * 3600_000));
  const next = ymd(new Date(end.getTime() + 12 * 3600_000));

  const longDate = start.toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TIMEZONE });

  return (
    <div>
      {isToday && <AutoRefresh seconds={20} />}
      <PageHeader
        title={isToday ? "Today's sales" : "Sales"}
        description={longDate}
        actions={
          <div className="inline-flex overflow-hidden rounded-xl border border-black/10 bg-white text-sm font-medium" role="group" aria-label="Choose day">
            <Link className="flex min-h-[44px] items-center gap-1 px-3 transition-colors hover:bg-black/[0.04]" href={`/staff/admin?date=${prev}`}>
              <Icon as={ChevronLeft} size={16} /> Previous day
            </Link>
            {!isToday && (
              <>
                <Link className="flex min-h-[44px] items-center gap-1 border-l border-black/10 px-3 transition-colors hover:bg-black/[0.04]" href={`/staff/admin?date=${next}`}>
                  Next day <Icon as={ChevronRight} size={16} />
                </Link>
                <Link className="flex min-h-[44px] items-center border-l border-black/10 bg-brand px-3 text-white transition hover:brightness-95" href="/staff/admin">
                  Today
                </Link>
              </>
            )}
          </div>
        }
      />

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Total received" value={kes(running)} highlight />
        <Stat label="Paid orders" value={String(orders.length)} />
        <Stat label="Drinks sold" value={String(cups)} />
      </div>

      <div className="card mt-6 overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="border-b border-black/[0.06] text-left">
            <tr className="text-xs font-medium uppercase tracking-wider text-ink/50">
              <th className="px-4 py-3 font-medium">Paid at</th>
              <th className="px-4 py-3 font-medium">Table</th>
              <th className="px-4 py-3 font-medium">Items</th>
              <th className="px-4 py-3 text-right font-medium">Total</th>
              <th className="px-4 py-3 text-right font-medium">Running total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.06]">
            {rows.map((o) => (
              <tr key={o.id}>
                <td className="num px-4 py-3">{timeOf(o.paidAt!)}</td>
                <td className="num px-4 py-3">{o.table.number === 0 ? "Takeaway" : o.table.number}</td>
                <td className="px-4 py-3 text-ink/70">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}</td>
                <td className="num px-4 py-3 text-right">{kes(o.total)}</td>
                <td className="num px-4 py-3 text-right font-semibold">{kes(o.running)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center text-ink/50">
                  No paid orders {isToday ? "yet today" : "on this day"}.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="t-small mt-3 text-ink/50">
        Only orders whose payment was confirmed by staff are counted. Use this to reconcile against the M-Pesa statement at close.
      </p>
    </div>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl p-4 ${highlight ? "col-span-2 bg-brand text-white sm:col-span-1" : "card"}`}>
      <p className={`label !mb-1 ${highlight ? "!text-white/70" : ""}`}>{label}</p>
      <p className="t-display num">{value}</p>
    </div>
  );
}
