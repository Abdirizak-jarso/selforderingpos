"use client";

import { useEffect, useState } from "react";
import { Download, Share, SquarePlus, MoreVertical } from "lucide-react";
import { Icon } from "./ui";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/** Is the app already running installed (full-screen, no browser bars)? */
function isInstalled() {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

/** The browser's own install offer, kept for a button of ours. Chrome, Edge and Android offer it; iPhone does not (see InstallHelp). */
function useInstall() {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    setInstalled(isInstalled());
    const onPrompt = (e: Event) => {
      e.preventDefault(); // we show our own button instead of the browser's mini bar
      setEvent(e as InstallEvent);
    };
    const onInstalled = () => {
      setEvent(null);
      setInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);
  const install = async () => {
    if (!event) return;
    await event.prompt();
    await event.userChoice.catch(() => null);
    setEvent(null); // an install prompt can only be used once
  };
  return { canInstall: !!event && !installed, installed, install };
}

/** A small "Install app" button for the staff header. Appears only when the browser says the app can be installed. */
export function InstallButton() {
  const { canInstall, install } = useInstall();
  if (!canInstall) return null;
  return (
    <button className="btn-ghost btn-sm gap-1.5" onClick={install}>
      <Icon as={Download} size={16} />
      Install app
    </button>
  );
}

/** Settings card: install button when available, plus how to do it by hand on each device. */
export function InstallHelp() {
  const { canInstall, installed, install } = useInstall();
  return (
    <section className="card p-5" aria-labelledby="install-title">
      <h2 id="install-title" className="t-h2">
        Install Riverside Coffee as an app
      </h2>
      <p className="mt-1 text-sm text-ink/60">
        Give the waiter board and admin their own icon on the home screen. It opens full-screen, like an app, and always shows live data.
      </p>
      {installed ? (
        <p className="badge badge-soft mt-4">Riverside Coffee is installed on this device</p>
      ) : canInstall ? (
        <button className="btn-primary mt-4 gap-2" onClick={install}>
          <Icon as={Download} size={18} />
          Install on this device
        </button>
      ) : null}
      <ul className="mt-4 space-y-3 text-sm">
        <li className="flex gap-3">
          <Icon as={MoreVertical} size={18} className="mt-0.5 shrink-0 text-brand" />
          <span>
            <b className="font-semibold">Android (Chrome):</b> tap the ⋮ menu, then <b>Install app</b> (or <b>Add to Home screen</b>).
          </span>
        </li>
        <li className="flex gap-3">
          <Icon as={Share} size={18} className="mt-0.5 shrink-0 text-brand" />
          <span>
            <b className="font-semibold">iPhone or iPad (Safari):</b> tap <b>Share</b>, then <b>Add to Home Screen</b>.
          </span>
        </li>
        <li className="flex gap-3">
          <Icon as={SquarePlus} size={18} className="mt-0.5 shrink-0 text-brand" />
          <span>
            <b className="font-semibold">Computer (Chrome or Edge):</b> click the install icon at the right of the address bar.
          </span>
        </li>
      </ul>
    </section>
  );
}
