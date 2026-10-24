import type { LucideIcon } from "lucide-react";

/** Lucide icon with the app's defaults: 20px, 1.5 stroke, hidden from screen readers. */
export function Icon({ as: I, size = 20, className = "" }: { as: LucideIcon; size?: number; className?: string }) {
  return <I width={size} height={size} strokeWidth={1.5} className={className} aria-hidden />;
}

/**
 * The one calm, centred layout used for waiting / pending / connecting / invalid / empty / error / 404 states:
 * an icon in a soft tinted circle, a headline, one line of explanation, one action.
 */
export function CalmScreen({
  icon,
  title,
  children,
  action,
  fullScreen = true,
  tone = "brand",
}: {
  icon: LucideIcon;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  fullScreen?: boolean;
  tone?: "brand" | "muted";
}) {
  return (
    <main className={`mx-auto flex max-w-md flex-col items-center justify-center px-6 py-10 text-center ${fullScreen ? "min-h-dvh" : ""}`}>
      <div className={`flex h-16 w-16 items-center justify-center rounded-full ${tone === "brand" ? "bg-blush/40 text-brand" : "bg-ink/5 text-ink/60"}`}>
        <Icon as={icon} size={28} />
      </div>
      <h1 className="t-h1 mt-6">{title}</h1>
      {children && <p className="mt-2 max-w-xs text-ink/60">{children}</p>}
      {action && <div className="mt-8 w-full max-w-xs">{action}</div>}
    </main>
  );
}

/** Page title block for admin pages: title + description on the left, primary action on the right. */
export function PageHeader({ title, description, actions }: { title: string; description?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="min-w-[14rem] flex-1">
        <h1 className="t-h1">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-ink/60">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A small spinning ring for buttons that are waiting on the server. Takes the button's text colour. */
export function Spinner({ size = 16 }: { size?: number }) {
  return (
    <span
      aria-hidden
      data-spinner
      style={{ width: size, height: size }}
      className="inline-block shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}

/** "It worked": the circle pops in and the tick draws itself. Ends fully drawn (also when motion is reduced). */
export function SuccessCheck() {
  return (
    <span data-testid="success-check" className="mx-auto flex h-16 w-16 animate-pop-in items-center justify-center rounded-full bg-blush/40 text-brand">
      <svg viewBox="0 0 24 24" width={32} height={32} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} strokeDasharray={1} className="animate-draw-check" />
      </svg>
    </span>
  );
}
