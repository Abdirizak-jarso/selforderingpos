import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { kes, todayRange, TIMEZONE } from "@/lib/format";
import { PageHeader } from "@/components/ui";
import { VOID_REASONS } from "@/lib/orders";
import { ActionTap, AdminForm, SubmitButton } from "../ui";
import { isLowLevel, reorderQty } from "@/lib/stock";
import { CopyList } from "./CopyList";
import { adjustStock, receiveDelivery, startTracking, stopTracking } from "../actions";

export const dynamic = "force-dynamic";

const when = (d: Date) => d.toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TIMEZONE });
const REASON_LABEL = { SALE: "Sold", RETURN: "Returned", RESTOCK: "Restocked", WASTE: "Waste", COUNT: "Counted" } as const;
const sign = (n: number) => (n > 0 ? `+${n}` : String(n));

export default async function InventoryPage() {
  const staff = await requireStaffPage("ADMIN", "/staff/admin/inventory");
  const inRestaurant = { category: { restaurant: { branches: { some: { id: staff.branchId } } } } };

  const [tracked, untracked, moves, today, lastSupplier, suppliers] = await Promise.all([
    prisma.menuItem.findMany({
      where: { ...inRestaurant, trackStock: true },
      orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }],
      include: { category: { select: { name: true } }, stock: { orderBy: { variant: "asc" } } },
    }),
    prisma.menuItem.findMany({
      where: { ...inRestaurant, trackStock: false },
      orderBy: [{ category: { sortOrder: "asc" } }, { sortOrder: "asc" }],
      select: { id: true, name: true, category: { select: { name: true } }, options: { select: { name: true } } },
    }),
    prisma.stockMovement.findMany({ where: { menuItem: inRestaurant }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.stockMovement.findMany({ where: { menuItem: inRestaurant, createdAt: { gte: todayRange().start } } }),
    // The latest supplier of each counted line, to group the shopping list.
    prisma.stockMovement.findMany({
      where: { reason: "RESTOCK", supplier: { not: null }, menuItem: inRestaurant },
      orderBy: { createdAt: "desc" },
      distinct: ["menuItemId", "variant"],
      select: { menuItemId: true, variant: true, supplier: true },
    }),
    prisma.stockMovement.findMany({ where: { supplier: { not: null }, menuItem: inRestaurant }, distinct: ["supplier"], orderBy: { supplier: "asc" }, select: { supplier: true }, take: 50 }),
  ]);

  const levels = tracked.flatMap((i) => i.stock.map((l) => ({ item: i, level: l })));
  const nameOf = (item: { name: string }, level: { variant: string }) => (level.variant ? `${item.name} · ${level.variant}` : item.name);
  const supplierOf = new Map(lastSupplier.map((m) => [m.menuItemId + "|" + m.variant, m.supplier!]));
  // The shopping list: everything low, with how many to order to get back up to its "order up to" number, grouped by its usual supplier.
  const low = levels.filter(({ level }) => isLowLevel(level)).map(({ item, level }) => ({ item, level, order: reorderQty(level), supplier: supplierOf.get(item.id + "|" + level.variant) ?? null }));
  const groups = new Map<string, typeof low>();
  for (const row of low) groups.set(row.supplier ?? "", [...(groups.get(row.supplier ?? "") ?? []), row]);
  const listText = Array.from(groups.entries())
    .map(([supplier, rows]) => [supplier || "Order", ...rows.map((r) => (r.order ? `- ${r.order} × ${nameOf(r.item, r.level)}` : `- ${nameOf(r.item, r.level)} (${r.level.qty <= 0 ? "out" : r.level.qty + " left"})`))].join("\n"))
    .join("\n\n");
  const stockValue = levels.reduce((sum, { level }) => sum + (level.unitCost != null ? Math.max(level.qty, 0) * level.unitCost : 0), 0);
  const uncosted = levels.filter(({ level }) => level.unitCost == null).length;
  const optionNames = Array.from(new Set(untracked.flatMap((i) => i.options.map((o) => o.name)))).sort();

  // Today, per counted line: opening = closing minus everything that moved today.
  type Row = { name: string; sold: number; returned: number; wasted: number; restocked: number; corrected: number; net: number; closing: number };
  const rows = new Map<string, Row>();
  for (const { item, level } of levels) rows.set(item.id + "|" + level.variant, { name: level.variant ? `${item.name} · ${level.variant}` : item.name, sold: 0, returned: 0, wasted: 0, restocked: 0, corrected: 0, net: 0, closing: level.qty });
  for (const m of today) {
    const r = m.menuItemId ? rows.get(m.menuItemId + "|" + m.variant) : undefined;
    if (!r) continue;
    // The starting count of an item that began being counted today is its opening stock, not something that moved today.
    if (m.reason === "COUNT" && m.note === "Starting count") continue;
    r.net += m.delta;
    if (m.reason === "SALE") r.sold -= m.delta;
    else if (m.reason === "RETURN") r.returned += m.delta;
    else if (m.reason === "WASTE") r.wasted -= m.delta;
    else if (m.reason === "RESTOCK") r.restocked += m.delta;
    else if (m.reason === "COUNT") r.corrected += m.delta; // a stock count that corrected the number
  }
  const summary = Array.from(rows.values()).filter((r) => r.net !== 0 || r.sold || r.wasted || r.restocked || r.returned || r.corrected);

  return (
    <div>
      <PageHeader
        title="Inventory"
        description="Count the items you sell by the piece, like croissants, donuts and bottled water. Each sale takes one off, an item that runs out shows as sold out to guests, and every change is logged here. Drinks made to order don't need counting."
      />

      {levels.length > 0 && (
        <p className="mt-4 text-sm text-ink/60">
          Stock value <b className="num text-ink">{kes(stockValue)}</b>
          {uncosted > 0 && <span> · {uncosted} item{uncosted === 1 ? " has" : "s have"} no cost yet (enter one when a delivery arrives)</span>}
        </p>
      )}

      {low.length > 0 && (
        <section className="mt-6 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4" aria-label="Shopping list">
          <div className="flex items-center gap-2">
            <h2 className="min-w-0 flex-1 font-semibold text-amber-900">To order</h2>
            <CopyList text={listText} />
          </div>
          <div className="mt-2 space-y-3 text-sm text-amber-900">
            {Array.from(groups.entries()).map(([supplier, rows]) => (
              <div key={supplier || "none"}>
                {groups.size > 1 || supplier ? <p className="font-medium">{supplier || "No supplier yet"}</p> : null}
                <ul>
                  {rows.map(({ item, level, order }) => (
                    <li key={level.id}>
                      {order ? (
                        <>
                          Order <b className="num">{order}</b> × {nameOf(item, level)} <span className="text-amber-800/70">({level.qty <= 0 ? "out" : `${level.qty} left`}, up to {level.targetQty})</span>
                        </>
                      ) : (
                        <>
                          {nameOf(item, level)}: <b className="num">{level.qty <= 0 ? "out" : `${level.qty} left`}</b> <span className="text-amber-800/70">· set an “Order up to” number below to get a quantity</span>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      <h2 className="t-h2 mt-8">Counted items</h2>
      {tracked.length === 0 && <p className="mt-2 text-ink/60">Nothing is counted yet. Add an item below to start.</p>}
      <div className="mt-3 space-y-4">
        {tracked.map((item) => (
          <article key={item.id} className="card p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold">{item.name}</h3>
                <p className="t-small text-ink/50">
                  {item.category.name} · sells at {kes(item.price)}
                  {item.stockOption ? ` · counted separately for each ${item.stockOption}` : ""}
                </p>
              </div>
              <ActionTap confirm="Tap again to stop counting" action={stopTracking.bind(null, item.id)}>
                Stop counting
              </ActionTap>
            </div>
            <ul className="mt-3 divide-y divide-black/[0.06]">
              {item.stock.map((l) => {
                const out = l.qty <= 0;
                const isLow = !out && l.qty <= l.lowAt;
                return (
                  <li key={l.id} className="py-3">
                    <div className="flex items-baseline gap-3">
                      <span className="min-w-0 flex-1 font-medium">{l.variant || "Whole item"}</span>
                      <span className={`num text-2xl font-semibold ${out ? "text-red-700" : isLow ? "text-amber-700" : ""}`}>{l.qty}</span>
                      <span className={`badge ${out ? "!bg-red-600/10 !text-red-700" : isLow ? "!bg-amber-500/15 !text-amber-800" : "!bg-green-600/10 !text-green-800"}`}>{out ? "Out" : isLow ? "Low" : "In stock"}</span>
                    </div>
                    {l.unitCost != null && (
                      <p className="t-small mt-0.5 text-ink/50">
                        Cost <span className="num">{kes(l.unitCost)}</span> each · worth <span className="num">{kes(Math.max(l.qty, 0) * l.unitCost)}</span>
                        {item.price > 0 && (
                          <>
                            {" "}· margin <span className="num">{Math.round(((item.price - l.unitCost) / item.price) * 100)}%</span>
                          </>
                        )}
                      </p>
                    )}
                    <AdminForm action={adjustStock} resetOnSuccess className="mt-2 flex flex-wrap items-end gap-2">
                      <input type="hidden" name="levelId" value={l.id} />
                      <label className="block">
                        <span className="sr-only">Action</span>
                        <select name="mode" className="input !h-11 !py-0 text-sm" defaultValue="restock" aria-label={`Action for ${item.name} ${l.variant}`}>
                          <option value="restock">Restock (add)</option>
                          <option value="waste">Waste (remove)</option>
                          <option value="count">Set count to</option>
                        </select>
                      </label>
                      <input name="qty" inputMode="numeric" className="input !h-11 w-20 text-sm" placeholder="Qty" aria-label="Quantity" />
                      <input name="note" className="input !h-11 min-w-0 flex-1 text-sm" placeholder="Note (optional)" maxLength={200} aria-label="Note" />
                      <label className="flex items-center gap-1.5 text-sm text-ink/60">
                        Low at
                        <input name="lowAt" inputMode="numeric" defaultValue={l.lowAt} className="input !h-11 w-16 text-sm" aria-label="Flag as low at" />
                      </label>
                      <label className="flex items-center gap-1.5 text-sm text-ink/60">
                        Order up to
                        <input name="targetQty" inputMode="numeric" defaultValue={l.targetQty || ""} placeholder="–" className="input !h-11 w-16 text-sm" aria-label="Order up to" />
                      </label>
                      <SubmitButton className="btn-primary btn-sm !h-11">Save</SubmitButton>
                    </AdminForm>
                  </li>
                );
              })}
            </ul>
          </article>
        ))}
      </div>

      {levels.length > 0 && (
        <>
          <h2 className="t-h2 mt-10">Receive a delivery</h2>
          <AdminForm action={receiveDelivery} resetOnSuccess className="card mt-3 flex flex-wrap items-end gap-3 p-4">
            <label className="block min-w-[200px] flex-1">
              <span className="label">What arrived</span>
              <select name="levelId" className="input w-full" required defaultValue="">
                <option value="" disabled>
                  Choose an item…
                </option>
                {levels.map(({ item, level }) => (
                  <option key={level.id} value={level.id}>
                    {nameOf(item, level)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="label">How many</span>
              <input name="qty" inputMode="numeric" required className="input w-24" />
            </label>
            <label className="block">
              <span className="label">Cost each (KES)</span>
              <input name="unitCost" inputMode="numeric" className="input w-28" placeholder="optional" />
            </label>
            <label className="block min-w-[160px]">
              <span className="label">Supplier</span>
              <input name="supplier" list="suppliers" maxLength={60} className="input w-full" placeholder="optional" />
              <datalist id="suppliers">
                {suppliers.map((m) => (
                  <option key={m.supplier} value={m.supplier!} />
                ))}
              </datalist>
            </label>
            <label className="block min-w-[160px] flex-1">
              <span className="label">Note</span>
              <input name="note" maxLength={200} className="input w-full" placeholder="e.g. invoice number" />
            </label>
            <SubmitButton>Add delivery</SubmitButton>
            <p className="t-small basis-full text-ink/50">The cost is averaged with what you already have, which gives each item’s cost, its margin and the stock value above.</p>
          </AdminForm>
        </>
      )}

      <h2 className="t-h2 mt-10">Count another item</h2>
      <AdminForm action={startTracking} resetOnSuccess className="card mt-3 flex flex-wrap items-end gap-3 p-4">
        <label className="block min-w-[200px] flex-1">
          <span className="label">Item</span>
          <select name="itemId" className="input w-full" required defaultValue="">
            <option value="" disabled>
              Choose an item…
            </option>
            {untracked.map((i) => (
              <option key={i.id} value={i.id}>
                {i.category.name} · {i.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Count separately for each</span>
          <select name="by" className="input" defaultValue="">
            <option value="">(one count for the item)</option>
            {optionNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Starting count</span>
          <input name="qty" inputMode="numeric" required className="input w-28" placeholder="e.g. 12" />
        </label>
        <label className="block">
          <span className="label">Low at</span>
          <input name="lowAt" inputMode="numeric" defaultValue={3} className="input w-24" />
        </label>
        <label className="block">
          <span className="label">Order up to</span>
          <input name="targetQty" inputMode="numeric" className="input w-24" placeholder="optional" />
        </label>
        <SubmitButton>Start counting</SubmitButton>
        <p className="t-small basis-full text-ink/50">
          For an item with flavours (like Donut), pick “Flavor” so each flavour has its own count. The starting count is given to each one; adjust them after.
        </p>
      </AdminForm>

      {summary.length > 0 && (
        <>
          <h2 className="t-h2 mt-10">Today</h2>
          <div className="card mt-3 overflow-x-auto">
            <table className="w-full min-w-[600px] text-sm">
              <thead>
                <tr className="border-b border-black/[0.06] text-left text-ink/50">
                  <th className="p-3 font-medium">Item</th>
                  <th className="p-3 text-right font-medium">Opening</th>
                  <th className="p-3 text-right font-medium">Sold</th>
                  <th className="p-3 text-right font-medium">Wasted</th>
                  <th className="p-3 text-right font-medium">Restocked</th>
                  <th className="p-3 text-right font-medium">Corrected</th>
                  <th className="p-3 text-right font-medium">Now</th>
                </tr>
              </thead>
              <tbody>
                {summary.map((r) => (
                  <tr key={r.name} className="border-b border-black/[0.04] last:border-0">
                    <td className="p-3">{r.name}</td>
                    <td className="num p-3 text-right">{r.closing - r.net}</td>
                    <td className="num p-3 text-right">{r.sold - r.returned}</td>
                    <td className="num p-3 text-right">{r.wasted}</td>
                    <td className="num p-3 text-right">{r.restocked}</td>
                    <td className="num p-3 text-right">{r.corrected > 0 ? `+${r.corrected}` : r.corrected}</td>
                    <td className="num p-3 text-right font-semibold">{r.closing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h2 className="t-h2 mt-10">History</h2>
      {moves.length === 0 ? (
        <p className="mt-2 text-ink/60">No stock changes yet.</p>
      ) : (
        <div className="card mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-black/[0.06] text-left text-ink/50">
                <th className="p-3 font-medium">When</th>
                <th className="p-3 font-medium">Item</th>
                <th className="p-3 font-medium">What</th>
                <th className="p-3 text-right font-medium">Change</th>
                <th className="p-3 text-right font-medium">Left</th>
                <th className="p-3 font-medium">By / note</th>
              </tr>
            </thead>
            <tbody>
              {moves.map((m) => (
                <tr key={m.id} className="border-b border-black/[0.04] last:border-0">
                  <td className="whitespace-nowrap p-3 text-ink/60">{when(m.createdAt)}</td>
                  <td className="p-3">{m.variant ? `${m.itemName} · ${m.variant}` : m.itemName}</td>
                  <td className="p-3">{REASON_LABEL[m.reason]}</td>
                  <td className={`num p-3 text-right font-medium ${m.delta < 0 ? "text-red-700" : "text-green-800"}`}>{sign(m.delta)}</td>
                  <td className="num p-3 text-right">{m.qtyAfter}</td>
                  <td className="p-3 text-ink/60">{[m.staffName, m.supplier, m.unitCost != null ? `${kes(m.unitCost)} each` : null, m.note].filter(Boolean).join(" · ") || (m.orderId ? "Order" : "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="t-small mt-6 text-ink/50">
        When an order is cancelled before it is served, or voided as “{VOID_REASONS[1]}”, “{VOID_REASONS[2]}” or “{VOID_REASONS[3]}”, its counted items go back on the count. A guest who left without paying, or an order cancelled after it was served, keeps them deducted, because the items were used. Fix any mistake with “Set count to”.
      </p>
    </div>
  );
}
