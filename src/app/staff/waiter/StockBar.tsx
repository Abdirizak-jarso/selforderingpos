"use client";

import { useState } from "react";
import { Package } from "lucide-react";
import { usePoll } from "@/lib/usePoll";
import { ActionButton } from "@/components/staff-ui";
import { BottomSheet } from "@/components/sheet";
import { Icon } from "@/components/ui";
import { recordWaste } from "../actions";

type Level = { id: string; name: string; variant: string; qty: number; lowAt: number };

const labelOf = (l: Level) => (l.variant ? `${l.name} · ${l.variant}` : l.name);
const isLow = (l: Level) => l.qty <= 0 || l.qty <= l.lowAt;

/**
 * A strip under the board's title: what is running low among the counted items (croissants, donuts…), and a sheet with
 * every count where a waiter can write off waste. Shows nothing at all when the restaurant doesn't count anything.
 */
export function StockBar({ onToast }: { onToast: (m: string) => void }) {
  const { data, refresh } = usePoll<{ levels: Level[] }>("/api/staff/stock", 30000);
  const [open, setOpen] = useState(false);
  const levels = data?.levels ?? [];
  if (levels.length === 0) return null;
  const low = levels.filter(isLow);

  return (
    <>
      <div className={`mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm ${low.length ? "bg-amber-500/10 text-amber-900" : "bg-ink/5 text-ink/60"}`}>
        <Icon as={Package} size={16} className="shrink-0" />
        <span className="min-w-0 flex-1">
          {low.length ? (
            <>
              <b className="font-semibold">Low:</b> {low.map((l) => `${labelOf(l)} (${l.qty <= 0 ? "out" : l.qty})`).join(", ")}
            </>
          ) : (
            "Stock levels are fine"
          )}
        </span>
        <button className="btn-ghost btn-sm" onClick={() => setOpen(true)}>
          Stock
        </button>
      </div>

      {open && (
        <BottomSheet label="Stock" onClose={() => setOpen(false)}>
          <div className="px-4 pb-6 pt-1">
            <h2 className="t-h2">Stock</h2>
            <p className="t-small mt-1 text-ink/55">Counts update as orders come in. Use “Write off” for anything dropped, spoiled or given away.</p>
            <ul className="mt-3 divide-y divide-black/[0.06]">
              {levels.map((l) => (
                <WasteRow key={l.id} level={l} onChange={refresh} onToast={onToast} />
              ))}
            </ul>
          </div>
        </BottomSheet>
      )}
    </>
  );
}

function WasteRow({ level: l, onChange, onToast }: { level: Level; onChange: () => void; onToast: (m: string) => void }) {
  const [qty, setQty] = useState("1");
  return (
    <li className="flex flex-wrap items-center gap-2 py-3">
      <span className="min-w-0 flex-1 font-medium leading-snug">{labelOf(l)}</span>
      <span className={`num w-10 text-right text-xl font-semibold ${l.qty <= 0 ? "text-red-700" : isLow(l) ? "text-amber-700" : ""}`}>{l.qty}</span>
      <input className="input !h-10 w-16 text-center text-sm" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, "").slice(0, 3))} aria-label={`How many ${labelOf(l)} to write off`} />
      <ActionButton
        className="btn-ghost btn-sm"
        confirm="Tap again to write off"
        action={() => recordWaste(l.id, Number(qty))}
        onDone={() => {
          onChange();
        }}
        onError={onToast}
      >
        Write off
      </ActionButton>
    </li>
  );
}
