"use client";

import { useState } from "react";
import { VOID_REASONS } from "@/lib/orders";
import { ActionTap } from "../ui";
import { voidOrder } from "../actions";

/** Pick why, then tap Void twice (a void can't be undone). */
export function VoidControl({ orderId }: { orderId: string }) {
  const [reason, setReason] = useState<string>(VOID_REASONS[0]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input !h-11 min-w-0 flex-1 !py-0 text-sm" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason for voiding">
        {VOID_REASONS.map((r) => (
          <option key={r}>{r}</option>
        ))}
      </select>
      <ActionTap className="btn-ghost btn-sm !h-11 !text-red-700" confirm="Tap again to void" action={() => voidOrder(orderId, reason)}>
        Void
      </ActionTap>
    </div>
  );
}
