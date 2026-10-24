"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";
import { Icon } from "@/components/ui";
import { clearTable } from "../actions";

/**
 * Print button for the receipt page. Once the print dialog closes the waiter is asked whether to clear the table,
 * because the browser reports "printed" even when the print dialog was cancelled, so clearing is never automatic.
 * Clearing is only offered for a paid order whose table has not been cleared yet.
 */
export function ReceiptActions({ tableId, tableNumber, canClear, autoPrint = false }: { tableId: string; tableNumber: number; canClear: boolean; autoPrint?: boolean }) {
  const router = useRouter();
  const [printedOnce, setPrintedOnce] = useState(false);
  const [prompt, setPrompt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const onAfterPrint = () => {
      setPrintedOnce(true);
      setPrompt(true);
    };
    window.addEventListener("afterprint", onAfterPrint);
    return () => window.removeEventListener("afterprint", onAfterPrint);
  }, []);

  // Coming from the table card's "Print receipt": open the print dialog as soon as the receipt (and its logo) are ready.
  useEffect(() => {
    if (!autoPrint) return;
    let cancelled = false;
    const ready = Promise.all(Array.from(document.images).map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
    ready.then(() => {
      if (!cancelled) window.print();
    });
    return () => {
      cancelled = true;
    };
  }, [autoPrint]);

  return (
    <>
      <button className="btn-primary gap-2" onClick={() => window.print()}>
        <Icon as={Printer} size={18} />
        {printedOnce ? "Print again" : "Print receipt"}
      </button>
      {prompt && canClear && (
        <div role="status" className="card basis-full animate-slide-up p-4">
          <p className="font-semibold">Receipt printed?</p>
          <p className="t-small mt-0.5 text-ink/60">
            If it came out, clear <span className="num">table {tableNumber}</span> so it is free for the next guests.
          </p>
          {error && <p className="mt-2 rounded-lg bg-red-600/10 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="btn-primary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const res = await clearTable(tableId);
                  if (!res.ok) setError(res.error);
                  else router.push("/staff/waiter");
                })
              }
            >
              {pending ? "Clearing…" : `Clear table ${tableNumber}`}
            </button>
            <button className="btn-ghost" disabled={pending} onClick={() => setPrompt(false)}>
              Not yet
            </button>
          </div>
        </div>
      )}
    </>
  );
}
