import Link from "next/link";
import type { Staff } from "@prisma/client";
import { logout } from "@/app/staff/actions";
import { Wordmark } from "./brand";
import { InstallButton } from "./InstallApp";

const VIEWS = [
  { href: "/staff/waiter", label: "Waiter", role: "WAITER" },
  { href: "/staff/admin", label: "Admin", role: "ADMIN" },
] as const;

export function StaffHeader({ staff, current }: { staff: Pick<Staff, "name" | "role">; current: string }) {
  const views = staff.role === "ADMIN" ? VIEWS : VIEWS.filter((v) => v.role === staff.role);
  return (
    <header className="sticky top-0 z-30 border-b border-black/[0.06] bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 px-4">
        <Wordmark name="Riverside Coffee" className="py-3 text-lg text-brand" />
        <nav className="flex gap-1" aria-label="Staff views">
          {views.map((v) => {
            const active = current.startsWith(v.href);
            return (
              <Link
                key={v.href}
                href={v.href}
                aria-current={active ? "page" : undefined}
                className={`relative flex min-h-[44px] items-center px-3 text-sm font-medium transition-colors ${
                  active ? "text-brand after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-brand" : "text-ink/60 hover:text-ink"
                }`}
              >
                {v.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-3 py-2 text-sm">
          <InstallButton />
          <span className="text-ink/60">{staff.name}</span>
          <form action={logout}>
            <button className="btn-ghost btn-sm">Sign out</button>
          </form>
        </div>
      </div>
    </header>
  );
}
