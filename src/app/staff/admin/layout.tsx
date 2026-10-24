import { requireStaffPage } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import { AdminSidebar, AdminTabs } from "./ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Riverside Coffee · Admin" };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaffPage("ADMIN", "/staff/admin");
  return (
    <>
      <div className="no-print">
        <StaffHeader staff={staff} current="/staff/admin" />
      </div>
      <AdminTabs />
      <div className="mx-auto flex max-w-6xl gap-8 px-4 pb-16 pt-6 md:pt-8">
        <AdminSidebar />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </>
  );
}
