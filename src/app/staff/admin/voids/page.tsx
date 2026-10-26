import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { kes, minutesAgo, optionSummary, tableLabel, TIMEZONE } from "@/lib/format";
import { STATUS_LABEL } from "@/lib/orders";
import { PageHeader } from "@/components/ui";
import { VoidControl } from "./VoidControl";

export const dynamic = "force-dynamic";

const when = (d: Date) => d.toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TIMEZONE });

export default async function VoidsPage() {
  const staff = await requireStaffPage("ADMIN", "/staff/admin/voids");
  const tables = await prisma.table.findMany({
    where: { branchId: staff.branchId },
    orderBy: { number: "asc" },
    include: {
      orders: {
        where: { OR: [{ closedAt: null }, { status: "CANCELLED" }] },
        orderBy: { createdAt: "asc" },
        include: { items: { orderBy: { id: "asc" } } },
      },
    },
  });

  // Voided orders are kept for 30 days of history; the newest first within a table.
  const since = new Date(Date.now() - 30 * 24 * 3600_000);
  const rows = tables.map((t) => ({
    ...t,
    open: t.orders.filter((o) => o.status !== "CANCELLED" && o.status !== "PAID"),
    voided: t.orders.filter((o) => o.status === "CANCELLED" && (o.voidedAt ?? o.closedAt ?? o.createdAt) >= since).reverse(),
  }));
  // Paid orders of the last 7 days can be voided too, so a wrong sale stops counting in the sales figures.
  const paid = await prisma.order.findMany({
    where: { status: "PAID", paidAt: { gte: new Date(Date.now() - 7 * 24 * 3600_000) }, table: { branchId: staff.branchId } },
    orderBy: { paidAt: "desc" },
    include: { table: { select: { number: true } }, items: { orderBy: { id: "asc" } } },
  });
  const voidedCount = rows.reduce((n, t) => n + t.voided.length, 0);
  const voidedTotal = rows.reduce((n, t) => n + t.voided.reduce((s, o) => s + o.total, 0), 0);

  return (
    <div>
      <PageHeader
        title="Voids"
        description="Void an order that was entered by mistake, left unpaid or paid in error. A voided order never counts as a sale, and the reason and who voided it are kept here."
      />

      <h2 className="t-h2 mt-8">Open orders, by table</h2>
      {rows.every((t) => t.open.length === 0) ? (
        <p className="mt-3 text-ink/60">No open orders right now.</p>
      ) : (
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          {rows
            .filter((t) => t.open.length > 0)
            .map((t) => (
              <section key={t.id} className="card p-4" aria-label={`${tableLabel(t.number)} open orders`}>
                <p className="label !mb-0">{t.number === 0 ? "Counter" : "Table"}</p>
                <p className="num text-[34px] font-semibold leading-none">{t.number === 0 ? "Takeaway" : t.number}</p>
                <ul className="mt-3 space-y-4">
                  {t.open.map((o) => (
                    <li key={o.id} className="border-t border-black/[0.06] pt-3">
                      <p className="text-sm">
                        <b className="num font-semibold">{kes(o.total)}</b> · {STATUS_LABEL[o.status]} · <span className="text-ink/50">{minutesAgo(o.createdAt)}</span>
                      </p>
                      <ul className="mt-1.5 space-y-0.5 text-sm text-ink/80">
                        {o.items.map((i) => (
                          <li key={i.id}>
                            <span className="num">{i.quantity}</span> × {i.name}
                            {optionSummary(i.selectedOptions) && <span className="t-small block text-ink/50">{optionSummary(i.selectedOptions)}</span>}
                          </li>
                        ))}
                      </ul>
                      <div className="mt-3">
                        <VoidControl orderId={o.id} />
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}

      <h2 className="t-h2 mt-10">Paid orders, last 7 days</h2>
      {paid.length === 0 ? (
        <p className="mt-3 text-ink/60">No paid orders in the last 7 days.</p>
      ) : (
        <ul className="card mt-3 divide-y divide-black/[0.06] px-4" aria-label="Paid orders">
          {paid.map((o) => (
            <li key={o.id} className="py-3 text-sm">
              <p>
                {o.table.number === 0 ? <b className="font-semibold">Takeaway</b> : <>Table <b className="num font-semibold">{o.table.number}</b></>} · <b className="num font-semibold">{kes(o.total)}</b>{" "}
                <span className="text-ink/50">· paid {when(o.paidAt ?? o.createdAt)}</span>
              </p>
              <p className="mt-0.5 text-ink/80">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
              <div className="mt-2">
                <VoidControl orderId={o.id} />
              </div>
            </li>
          ))}
        </ul>
      )}

      <h2 className="t-h2 mt-10">Voided orders, by table</h2>
      <p className="t-small mt-1 text-ink/50">
        Last 30 days · <span className="num">{voidedCount}</span> voided · <span className="num">{kes(voidedTotal)}</span> not counted as sales
      </p>
      {voidedCount === 0 ? (
        <p className="mt-3 text-ink/60">Nothing has been voided.</p>
      ) : (
        <div className="mt-3 space-y-4">
          {rows
            .filter((t) => t.voided.length > 0)
            .map((t) => (
              <section key={t.id} className="card p-4" aria-label={`${tableLabel(t.number)} voided orders`}>
                <h3 className="font-medium">
                  {t.number === 0 ? "Takeaway" : <>Table <span className="num">{t.number}</span></>}{" "}
                  <span className="t-small font-normal text-ink/50">
                    · {t.voided.length} voided · {kes(t.voided.reduce((s, o) => s + o.total, 0))}
                  </span>
                </h3>
                <ul className="mt-2 divide-y divide-black/[0.06]">
                  {t.voided.map((o) => (
                    <li key={o.id} className="py-3 text-sm">
                      <p>
                        <b className="num font-semibold">{kes(o.total)}</b> <span className="text-ink/50">· {when(o.voidedAt ?? o.closedAt ?? o.createdAt)}</span>
                      </p>
                      <p className="mt-0.5 text-ink/80">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}</p>
                      <p className="t-small mt-0.5 text-ink/50">
                        {o.voidReason ?? "No reason recorded"}
                        {o.voidedBy ? ` · by ${o.voidedBy}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
    </div>
  );
}
