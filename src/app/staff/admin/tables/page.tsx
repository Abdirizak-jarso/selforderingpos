/* eslint-disable @next/next/no-img-element */
import QRCode from "qrcode";
import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { publicBaseUrl } from "@/lib/baseUrl";
import { wifiQrText } from "@/lib/wifi";
import { TABLE_STATE_LABEL, tableState } from "@/lib/orders";
import { PageHeader } from "@/components/ui";
import { AdminForm, ActionTap, SubmitButton } from "../ui";
import { createTable, regenerateTableQr } from "../actions";
import { PrintButton } from "./PrintButton";

export const dynamic = "force-dynamic";

export default async function TablesAdminPage() {
  const staff = await requireStaffPage("ADMIN", "/staff/admin/tables");
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: staff.branchId }, include: { restaurant: true } });
  const tables = await prisma.table.findMany({
    where: { branchId: branch.id, isCounter: false }, // the takeaway counter has no QR code
    orderBy: { number: "asc" },
    include: { orders: { where: { closedAt: null }, orderBy: { createdAt: "desc" }, take: 1, select: { status: true } } },
  });
  const base = publicBaseUrl();
  const primary = branch.restaurant.themePrimary;

  const { wifiName, wifiPassword } = branch.restaurant;
  // One Wi-Fi QR for the whole venue (same on every stand), printed next to each table's menu QR.
  const wifiQr = wifiName
    ? await QRCode.toDataURL(wifiQrText(wifiName, wifiPassword), { width: 420, margin: 1, errorCorrectionLevel: "M", color: { dark: primary, light: "#ffffff" } })
    : null;

  const withQr = await Promise.all(
    tables.map(async (t) => {
      const url = `${base}/order/${t.qrToken}`;
      const qr = await QRCode.toDataURL(url, { width: 560, margin: 1, errorCorrectionLevel: "M", color: { dark: primary, light: "#ffffff" } });
      return { ...t, url, qr, state: tableState(t.status, t.orders[0]?.status) };
    }),
  );
  const nextNumber = (tables.at(-1)?.number ?? 0) + 1;

  return (
    <div>
      <div className="no-print">
        <PageHeader
          title="Tables & QR codes"
          description={
            <>
              Print these and place one on each table. Codes point to <code className="rounded bg-ink/5 px-1">{base}</code>
              {process.env.PUBLIC_BASE_URL ? "" : " (the address you're viewing this from — set PUBLIC_BASE_URL to change it)"}.
            </>
          }
          actions={
            <>
              <AdminForm action={createTable} className="flex flex-wrap items-center gap-2">
                <input name="number" type="number" min={1} defaultValue={nextNumber} className="input !w-24" aria-label="Table number" />
                <SubmitButton className="btn-ghost btn-sm">Add table</SubmitButton>
              </AdminForm>
              <PrintButton />
            </>
          }
        />
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 md:grid-cols-3 print:grid-cols-2 print:gap-6">
        {withQr.map((t) => (
          <article key={t.id} className="card flex break-inside-avoid flex-col items-center p-5 text-center print:border-ink/20">
            <p className="label !mb-0">{branch.restaurant.name}</p>
            <p className="t-display num">Table {t.number}</p>
            <div className={`mt-3 grid w-full gap-3 ${wifiQr ? "grid-cols-2" : "max-w-[220px] grid-cols-1"}`}>
              {wifiQr && (
                <figure className="min-w-0">
                  <img src={wifiQr} alt={`QR code to join the ${wifiName} Wi-Fi`} className="w-full" />
                  <figcaption className="mt-1 text-sm text-ink/70">
                    <b className="font-semibold text-ink">1.</b> Connect to Wi‑Fi
                  </figcaption>
                </figure>
              )}
              <figure className="min-w-0">
                <img src={t.qr} alt={`QR code for table ${t.number}`} className="w-full" />
                <figcaption className="mt-1 text-sm text-ink/70">
                  {wifiQr && <b className="font-semibold text-ink">2. </b>}Scan to order
                </figcaption>
              </figure>
            </div>
            <div className="no-print mt-3 w-full border-t border-black/[0.06] pt-3 text-xs text-ink/50">
              <p>Now: {TABLE_STATE_LABEL[t.state]}</p>
              <a href={t.url} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center justify-center truncate text-brand underline-offset-2 hover:underline">
                Open customer view ↗
              </a>
              <div className="mt-2 flex justify-center gap-2">
                <a href={t.qr} download={`riversidecoffee-table-${t.number}.png`} className="btn-ghost btn-sm">
                  Download
                </a>
                <ActionTap action={regenerateTableQr.bind(null, t.id)} confirm="Old QR stops working!" className="btn-ghost btn-sm">
                  New code
                </ActionTap>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
