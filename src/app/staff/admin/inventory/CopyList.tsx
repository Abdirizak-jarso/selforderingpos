"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Icon } from "@/components/ui";

/** Copies the shopping list as plain text (to paste into WhatsApp or a message to the supplier). */
export function CopyList({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost btn-sm gap-1.5"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 2000);
        } catch {
          window.prompt("Copy this list:", text); // clipboard blocked: show it so it can be copied by hand
        }
      }}
    >
      <Icon as={done ? Check : Copy} size={16} />
      {done ? "Copied" : "Copy list"}
    </button>
  );
}
