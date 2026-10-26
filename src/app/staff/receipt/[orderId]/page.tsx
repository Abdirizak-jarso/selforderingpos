/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { kes, optionSummary, tableLabel, TIMEZONE } from "@/lib/format";
import { paymentLines } from "@/lib/payment";
import { ReceiptActions } from "../ReceiptActions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Riverside Coffee · Receipt" };

export default async function ReceiptPage({ params, searchParams }: { params: { orderId: string }; searchParams: { print?: string } }) {
  const staff = await requireStaffPage("WAITER", `/staff/receipt/${params.orderId}`);
  const order = await prisma.order.findFirst({
    where: { id: params.orderId, table: { branchId: staff.branchId } },
    include: { items: true, table: { include: { branch: { include: { restaurant: true } } } } },
  });
  if (!order) notFound();
  // Every order the table placed in this seating goes on one receipt (second rounds, other phones). Cancelled ones are left off.
  // A takeaway ticket is its own receipt: the counter's "seating" is shared by every customer, so it must not be grouped.
  const takeaway = order.table.isCounter;
  const orders = order.seatingId && !takeaway
    ? await prisma.order.findMany({
        where: { tableId: order.tableId, seatingId: order.seatingId, status: { not: "CANCELLED" } },
        orderBy: { createdAt: "asc" },
        include: { items: true },
      })
    : [order];
  const items = orders.flatMap((o) => o.items);
  const total = orders.reduce((n, o) => n + o.total, 0);

  const restaurant = order.table.branch.restaurant;
  const paid = takeaway ? order.status === "PAID" || !!order.paidAt : orders.every((o) => o.status === "PAID");
  const when = new Date(order.paidAt ?? order.createdAt).toLocaleString("en-KE", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: TIMEZONE,
  });

  return (
    <>
      <div className="no-print">
        <StaffHeader staff={staff} current="/staff/waiter" />
        <div className="mx-auto flex max-w-sm flex-wrap items-center gap-2 px-4 pt-4">
          <Link href="/staff/waiter" className="btn-ghost">
            Back
          </Link>
          <ReceiptActions tableId={order.tableId} tableNumber={order.table.number} canClear={!takeaway && paid && orders.some((o) => !o.closedAt)} autoPrint={searchParams.print === "1"} />
        </div>
      </div>

      <style>{`@media print { @page { margin: 4mm; } body { background: white; } }`}</style>

      <main className="mx-auto my-4 w-full max-w-[80mm] bg-white p-4 font-mono text-[13px] leading-snug text-black border border-black/[0.06] print:my-0 print:border-0">
        <div className="text-center">
          {restaurant.logoUrl && (
            // Receipt printers are black and white: a high-contrast grayscale logo prints crisply instead of as a grey smudge.
            <img
              src={restaurant.logoUrl}
              alt={restaurant.name}
              width={72}
              height={72}
              className="mx-auto mb-2 h-[72px] w-[72px] object-contain [filter:grayscale(1)_contrast(1.6)]"
            />
          )}
          <p className="text-lg font-bold uppercase tracking-wide">{restaurant.name}</p>
          <p>{order.table.branch.name}</p>
          {/* where the guest pays: Paybill + Account (or a till for older set-ups) */}
          {paymentLines({ paybill: restaurant.paybillNumber, account: restaurant.paybillAccount, till: restaurant.tillNumber }).map((l) => (
            <p key={l.key}>
              {l.label}: {l.value}
            </p>
          ))}
          {restaurant.paybillNumber && restaurant.paybillAccountName && <p>Name: {restaurant.paybillAccountName}</p>}
        </div>

        <hr className="my-2 border-dashed border-black" />
        <div className="flex justify-between">
          <span>{tableLabel(order.table.number)}{order.customerName ? ` · ${order.customerName}` : ""}</span>
          <span>{when}</span>
        </div>
        <p>{orders.length > 1 ? `Orders ${orders.map((o) => `#${o.id.slice(-6).toUpperCase()}`).join(", ")}` : `Order #${order.id.slice(-6).toUpperCase()}`}</p>
        <hr className="my-2 border-dashed border-black" />

        <ul className="space-y-1.5">
          {items.map((i) => (
            <li key={i.id}>
              <div className="flex justify-between gap-2">
                <span>
                  {i.quantity} × {i.name}
                </span>
                <span>{kes(i.unitPrice * i.quantity)}</span>
              </div>
              {optionSummary(i.selectedOptions) && <p className="pl-3 text-[11px]">{optionSummary(i.selectedOptions)}</p>}
              {i.notes && <p className="pl-3 text-[11px] italic">“{i.notes}”</p>}
            </li>
          ))}
        </ul>

        <hr className="my-2 border-dashed border-black" />
        <div className="flex justify-between text-base font-bold">
          <span>TOTAL</span>
          <span>{kes(total)}</span>
        </div>
        <p className="mt-1 text-center">{paid ? "PAID — M-Pesa" : "NOT YET PAID"}</p>
        <hr className="my-2 border-dashed border-black" />
        <p className="text-center">Thank you for visiting!</p>
      </main>
    </>
  );
}
