"use client";

import { useEffect, useState, useTransition } from "react";
import { Delete } from "lucide-react";
import { Spinner } from "@/components/ui";
import { login } from "../actions";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];

export function PinPad({ next }: { next?: string }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const press = (k: string) => {
    setError(null);
    if (k === "⌫") setPin((p) => p.slice(0, -1));
    else if (k) setPin((p) => (p.length < 8 ? p + k : p));
  };

  const submit = () =>
    start(async () => {
      const res = await login(pin, next);
      // On success the action redirects; we only get here on failure.
      if (res && !res.ok) {
        setError(res.error);
        setPin("");
      }
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
      else if (e.key === "Enter" && pin.length >= 4) submit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="mt-6 w-full max-w-xs">
      <div className="flex h-8 items-center justify-center gap-3" aria-label={`${pin.length} digits entered`}>
        {/* six dots by default (PINs are 4-8 digits); the row grows if the PIN is longer */}
        {Array.from({ length: Math.max(6, pin.length) }).map((_, i) => (
          <span key={i} className={`h-3 w-3 rounded-full transition-colors duration-150 ${i < pin.length ? "bg-blush" : "bg-white/20"}`} />
        ))}
      </div>
      <p className="mt-2 min-h-[1.25rem] text-center text-sm text-blush" role="alert">
        {error}
      </p>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {KEYS.map((k, i) =>
          k ? (
            <button
              key={i}
              onClick={() => press(k)}
              aria-label={k === "⌫" ? "Delete" : k}
              className="num flex h-16 items-center justify-center rounded-2xl bg-white/10 text-2xl font-medium transition-colors duration-150 hover:bg-white/[0.14] active:bg-white/25"
            >
              {k === "⌫" ? <Delete width={24} height={24} strokeWidth={1.5} aria-hidden /> : k}
            </button>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
      <button className="btn-accent mt-6 w-full" disabled={pin.length < 4 || pending} onClick={submit}>
        {pending ? (
          <>
            <Spinner /> Signing in…
          </>
        ) : (
          "Sign in"
        )}
      </button>
    </div>
  );
}
