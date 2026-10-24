import { prisma } from "@/lib/db";
import { requireStaffPage } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { AdminForm, ActionTap, SubmitButton } from "../ui";
import { createStaff, deleteStaff, resetStaffPin } from "../actions";

export const dynamic = "force-dynamic";

const ROLE_LABEL = { WAITER: "Waiter", KITCHEN: "Kitchen", ADMIN: "Admin" } as const;
const ROLE_HELP = {
  WAITER: "Claims tables, handles new orders and delivery, confirms payments",
  KITCHEN: "Retired: the kitchen screen was removed, so this account can no longer sign in",
  ADMIN: "Everything, including menu, staff and sales",
};

export default async function StaffAdminPage() {
  const me = await requireStaffPage("ADMIN", "/staff/admin/staff");
  const staff = await prisma.staff.findMany({ where: { branchId: me.branchId }, orderBy: [{ role: "asc" }, { name: "asc" }] });

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_340px]">
      <div>
        <PageHeader title="Staff" description="Each person signs in with their own PIN. PINs are stored hashed and can't be viewed — only reset." />
        <ul className="mt-6 space-y-3">
          {staff.map((s) => (
            <li key={s.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex-1">
                  <p className="font-medium">
                    {s.name} {s.id === me.id && <span className="text-xs text-ink/40">(you)</span>}
                  </p>
                  <p className="t-small text-ink/50">{ROLE_HELP[s.role]}</p>
                </div>
                <span className="badge badge-soft">{ROLE_LABEL[s.role]}</span>
                {s.id !== me.id && (
                  <ActionTap action={deleteStaff.bind(null, s.id)} confirm="Tap again to remove" className="btn-ghost btn-sm !text-red-700">
                    Remove
                  </ActionTap>
                )}
              </div>
              <details className="mt-2">
                <summary className="flex min-h-[44px] cursor-pointer list-none items-center text-sm font-medium text-brand [&::-webkit-details-marker]:hidden">Reset PIN</summary>
                <AdminForm action={resetStaffPin} resetOnSuccess className="mt-2 flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={s.id} />
                  <input name="pin" inputMode="numeric" pattern="\d{4,8}" placeholder="New 4–8 digit PIN" className="input !w-56" required autoComplete="off" />
                  <SubmitButton className="btn-ghost btn-sm">Set PIN</SubmitButton>
                </AdminForm>
              </details>
            </li>
          ))}
        </ul>
      </div>

      <aside>
        <div className="card sticky top-20 p-5">
          <h2 className="t-h2">Add staff member</h2>
          <AdminForm action={createStaff} resetOnSuccess className="mt-4 space-y-3">
            <label className="block">
              <span className="label">Name</span>
              <input name="name" className="input" required maxLength={60} />
            </label>
            <label className="block">
              <span className="label">Role</span>
              <select name="role" className="input" defaultValue="WAITER">
                <option value="WAITER">Waiter</option>
                <option value="ADMIN">Admin</option>
              </select>
            </label>
            <label className="block">
              <span className="label">PIN (4–8 digits)</span>
              <input name="pin" inputMode="numeric" pattern="\d{4,8}" className="input" required autoComplete="off" />
            </label>
            <SubmitButton className="btn-primary w-full">Add staff member</SubmitButton>
          </AdminForm>
        </div>
      </aside>
    </div>
  );
}
