"use client";

import { useEffect } from "react";

/**
 * Bottom sheet: dims the page, slides up from the bottom, closes on backdrop tap or Escape.
 * `footer` stays pinned below the scrolling content (quantity stepper + primary button).
 */
export function BottomSheet({
  label,
  onClose,
  hero,
  children,
  footer,
}: {
  label: string;
  onClose: () => void;
  hero?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <div aria-hidden className="absolute inset-0 animate-fade-in bg-black/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="relative flex max-h-[92dvh] w-full max-w-2xl animate-sheet-up flex-col overflow-hidden rounded-t-3xl bg-white shadow-[0_-8px_32px_rgba(0,0,0,0.12)]"
      >
        <div className="flex justify-center pb-1 pt-2.5" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-ink/15" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {hero}
          {children}
        </div>
        {footer && (
          <div className="border-t border-black/[0.06] bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">{footer}</div>
        )}
      </div>
    </div>
  );
}
