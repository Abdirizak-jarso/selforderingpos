"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useFormState, useFormStatus } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import { Ban, ChartColumn, Package, QrCode, Settings, Star, TrendingUp, UtensilsCrossed, Users } from "lucide-react";
import { Icon, Spinner } from "@/components/ui";
import type { FormState } from "./actions";

/** A form bound to an admin server action, showing its success/error message inline. */
export function AdminForm({
  action,
  children,
  className = "",
  resetOnSuccess = false,
}: {
  action: (state: FormState, fd: FormData) => Promise<FormState>;
  children: React.ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
}) {
  const [state, formAction] = useFormState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!state) return;
    if (state.ok && resetOnSuccess) ref.current?.reset();
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 3500);
    return () => clearTimeout(t);
  }, [state, resetOnSuccess]);

  return (
    <form ref={ref} action={formAction} className={className}>
      {children}
      {state && visible && (
        <p
          className={`basis-full rounded-lg px-3 py-2 text-sm animate-fade-in ${state.ok ? "bg-green-600/10 text-green-800" : "bg-red-600/10 text-red-700"}`}
          role="status"
        >
          {state.message}
        </p>
      )}
    </form>
  );
}

export function SubmitButton({ children, className = "btn-primary btn-sm" }: { children: React.ReactNode; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending}>
      {pending ? (
        <>
          <Spinner /> Saving…
        </>
      ) : (
        children
      )}
    </button>
  );
}

/** Button for a bound server action; `confirm` requires a second tap (for destructive actions). */
export function ActionTap({
  action,
  confirm,
  className = "btn-ghost btn-sm",
  children,
}: {
  action: () => Promise<FormState | void>;
  confirm?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [pending, start] = useTransition();
  const [arming, setArming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!arming) return;
    const t = setTimeout(() => setArming(false), 3500);
    return () => clearTimeout(t);
  }, [arming]);

  return (
    <span className="inline-flex flex-col items-start">
      <button
        type="button"
        disabled={pending}
        className={`${className} ${arming ? "!border-transparent !bg-red-600 !text-white" : ""}`}
        onClick={() => {
          if (confirm && !arming) return setArming(true);
          setArming(false);
          start(async () => {
            const res = await action();
            setError(res && !res.ok ? res.message : null);
          });
        }}
      >
        {pending ? <Spinner /> : arming ? confirm : children}
      </button>
      {error && <span className="mt-1 text-xs text-red-700">{error}</span>}
    </span>
  );
}

export function AutoRefresh({ seconds = 15 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}

const TABS = [
  { href: "/staff/admin", label: "Today's sales", icon: TrendingUp },
  { href: "/staff/admin/analytics", label: "Analytics", icon: ChartColumn },
  { href: "/staff/admin/menu", label: "Menu", icon: UtensilsCrossed },
  { href: "/staff/admin/inventory", label: "Inventory", icon: Package },
  { href: "/staff/admin/tables", label: "Tables & QR", icon: QrCode },
  { href: "/staff/admin/voids", label: "Voids", icon: Ban },
  { href: "/staff/admin/reviews", label: "Reviews", icon: Star },
  { href: "/staff/admin/staff", label: "Staff", icon: Users },
  { href: "/staff/admin/settings", label: "Settings", icon: Settings },
];

const isActive = (path: string, href: string) => (href === "/staff/admin" ? path === href : path.startsWith(href));

/** Narrow screens: a scrolling tab bar under the header (hidden from md up, where the sidebar takes over). */
export function AdminTabs() {
  const path = usePathname();
  return (
    <nav className="no-print border-b border-black/[0.06] bg-white md:hidden" aria-label="Admin sections">
      <div className="mx-auto flex max-w-6xl overflow-x-auto px-2 [scrollbar-width:none]">
        {TABS.map((t) => {
          const active = isActive(path, t.href);
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={`relative flex min-h-[44px] shrink-0 items-center whitespace-nowrap px-3 text-sm font-medium transition-colors ${
                active ? "text-brand after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-brand" : "text-ink/60 hover:text-ink"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** Desktop: left sidebar navigation. */
export function AdminSidebar() {
  const path = usePathname();
  return (
    <nav className="no-print sticky top-20 hidden w-52 shrink-0 self-start md:block" aria-label="Admin sections">
      <ul className="space-y-1">
        {TABS.map((t) => {
          const active = isActive(path, t.href);
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
                  active ? "bg-blush/40 text-brand" : "text-ink/70 hover:bg-black/[0.04] hover:text-ink"
                }`}
              >
                <Icon as={t.icon} size={18} />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
