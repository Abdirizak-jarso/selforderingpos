"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Volume2, VolumeX } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { chime, unlockAudio } from "@/lib/chime";
import { Icon, Spinner } from "./ui";

type ActionResult = { ok: true } | { ok: false; error: string };

/** Button that runs a server action, shows pending state, and reports errors via onError. */
export function ActionButton({
  action,
  onDone,
  onError,
  confirm,
  className = "btn-primary btn-sm",
  children,
}: {
  action: () => Promise<ActionResult>;
  onDone?: () => void;
  onError?: (msg: string) => void;
  /** Require a second tap for irreversible actions; the value is the confirm label. */
  confirm?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const [pending, start] = useTransition();
  const [arming, setArming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <button
      className={`${className} ${arming ? "!bg-ink !text-white" : ""}`}
      disabled={pending}
      onClick={() => {
        if (confirm && !arming) {
          setArming(true);
          timer.current = setTimeout(() => setArming(false), 3500);
          return;
        }
        setArming(false);
        start(async () => {
          const res = await action();
          if (!res.ok) onError?.(res.error);
          onDone?.();
        });
      }}
    >
      {pending ? (
        <>
          <Spinner />
          <span className="sr-only">Working…</span>
        </>
      ) : arming ? (
        confirm
      ) : (
        children
      )}
    </button>
  );
}

/** Sound on/off toggle; enabling it doubles as the user gesture browsers need for audio. */
export function useSoundToggle(key: string) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(key) === "1") {
        // Still needs a gesture after reload: unlock on the first tap anywhere.
        const unlock = () => {
          unlockAudio();
          setOn(true);
        };
        window.addEventListener("pointerdown", unlock, { once: true });
        return () => window.removeEventListener("pointerdown", unlock);
      }
    } catch {}
  }, [key]);

  const toggle = () => {
    const next = !on;
    if (next) {
      unlockAudio();
      chime([660], 1);
    }
    setOn(next);
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {}
  };
  return { on, toggle };
}

export function SoundButton({ on, toggle }: { on: boolean; toggle: () => void }) {
  return (
    <button onClick={toggle} className={`${on ? "btn-ghost btn-sm" : "btn-accent btn-sm animate-pulse"} gap-1.5`}>
      <Icon as={on ? Volume2 : VolumeX} size={16} />
      {on ? "Sound on" : "Tap to enable sound"}
    </button>
  );
}

/** Keep a kitchen/waiter tablet screen from sleeping while the page is open (where supported). */
export function useWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const acquire = () =>
      navigator.wakeLock
        .request("screen")
        .then((l) => (lock = l))
        .catch(() => {});
    acquire();
    const onVisible = () => document.visibilityState === "visible" && acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, [enabled]);
}

/**
 * A staff alert: white banner with an icon, message, detail and actions. A 4px coloured edge on the
 * left pulses while the alert is waiting to be handled. (Replaces the old full-screen flash; the chime is unchanged.)
 */
export function AlertBanner({
  icon,
  title,
  detail,
  tone = "brand",
  children,
}: {
  icon: LucideIcon;
  title: string;
  detail?: React.ReactNode;
  tone?: "brand" | "ready";
  children?: React.ReactNode;
}) {
  const ready = tone === "ready";
  return (
    <div className="relative flex animate-alert-in flex-wrap items-center gap-3 overflow-hidden rounded-2xl border border-black/[0.06] bg-white py-3 pl-5 pr-3">
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1 animate-edge-pulse ${ready ? "bg-green-600" : "bg-brand"}`} />
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${ready ? "bg-green-600/10 text-green-700" : "bg-blush/40 text-brand"}`}>
        <Icon as={icon} />
      </span>
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold leading-snug">{title}</p>
        {detail && <div className="t-small text-ink/60">{detail}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Toast({ message, onClose }: { message: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [message, onClose]);
  if (!message) return null;
  return (
    <div className="fixed inset-x-0 bottom-4 z-50 flex justify-center px-4" role="status">
      <div className="animate-slide-up rounded-xl bg-ink px-4 py-3 text-sm text-white shadow-lg">{message}</div>
    </div>
  );
}
