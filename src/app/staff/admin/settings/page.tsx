import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { AdminForm, SubmitButton } from "../ui";
import { updateRestaurant } from "../actions";
import { InstallHelp } from "@/components/InstallApp";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const me = await requireStaffPage("ADMIN", "/staff/admin/settings");
  const { restaurant: r } = await prisma.branch.findUniqueOrThrow({ where: { id: me.branchId }, include: { restaurant: true } });

  return (
    <div className="max-w-xl">
      <PageHeader title="Settings" description="Your restaurant name, how guests pay, colours and logo." />
      <AdminForm action={updateRestaurant} className="card mt-6 space-y-5 p-5">
        <label className="block">
          <span className="label">Restaurant name</span>
          <input name="name" className="input" defaultValue={r.name} required />
        </label>
        <fieldset className="space-y-4">
          <legend className="label !mb-0">How guests pay (M-Pesa)</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="label">Paybill number</span>
              <input name="paybillNumber" inputMode="numeric" className="input num" defaultValue={r.paybillNumber ?? ""} placeholder="630640" />
            </label>
            <label className="block">
              <span className="label">Account number</span>
              <input name="paybillAccount" className="input num" defaultValue={r.paybillAccount ?? ""} maxLength={20} placeholder="112300" />
            </label>
          </div>
          <label className="block">
            <span className="label">Account name (shown to guests)</span>
            <input name="paybillAccountName" className="input" defaultValue={r.paybillAccountName ?? ""} maxLength={60} placeholder="Name registered on the Paybill" />
          </label>
          <span className="block text-xs text-ink/50">Printed on every receipt as &ldquo;Paybill&rdquo; and &ldquo;Account&rdquo;.</span>
          <label className="block">
            <span className="label">Till number (only if you use a till instead of a Paybill)</span>
            <input name="tillNumber" inputMode="numeric" className="input num" defaultValue={r.tillNumber ?? ""} />
          </label>
        </fieldset>
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="label">Primary color</span>
            <input name="themePrimary" type="color" className="h-11 w-full cursor-pointer rounded-xl border border-black/10 bg-white p-1" defaultValue={r.themePrimary} />
          </label>
          <label className="block">
            <span className="label">Accent color</span>
            <input name="themeAccent" type="color" className="h-11 w-full cursor-pointer rounded-xl border border-black/10 bg-white p-1" defaultValue={r.themeAccent} />
          </label>
        </div>
        <label className="block">
          <span className="label">Logo URL</span>
          <input name="logoUrl" className="input" defaultValue={r.logoUrl ?? ""} placeholder="/riversidecoffee-logo.svg" />
          <span className="mt-1 block text-xs text-ink/50">Put the real logo file in /public and reference it as /filename.png.</span>
        </label>
        <label className="block">
          <span className="label">Welcome wallpaper URL (optional)</span>
          <input name="wallpaperUrl" className="input" defaultValue={r.wallpaperUrl ?? ""} placeholder="/wallpaper.jpg" />
          <span className="mt-1 block text-xs text-ink/50">A picture in your restaurant&apos;s style, shown behind the customer&apos;s welcome screen.</span>
        </label>
        <fieldset className="space-y-4 border-t border-black/[0.06] pt-5">
          <legend className="label !mb-0">Guest Wi-Fi (for the table stand)</legend>
          <label className="block">
            <span className="label">Wi-Fi name</span>
            <input name="wifiName" className="input" defaultValue={r.wifiName ?? ""} maxLength={32} autoComplete="off" />
          </label>
          <label className="block">
            <span className="label">Wi-Fi password</span>
            <input name="wifiPassword" className="input" defaultValue={r.wifiPassword ?? ""} maxLength={63} autoComplete="off" />
            <span className="mt-1 block text-xs text-ink/50">Shown as a second QR code on each table card in Tables &amp; QR, so guests connect first, then scan the menu. Leave empty for an open network.</span>
          </label>
        </fieldset>
        <SubmitButton>Save settings</SubmitButton>
      </AdminForm>
      <div className="mt-6">
        <InstallHelp />
      </div>
    </div>
  );
}
