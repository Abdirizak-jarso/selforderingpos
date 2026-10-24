"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { CalmScreen } from "@/components/ui";

/** Shown when a page crashes. A customer mid-order gets a way forward instead of a blank screen. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("Page error", error.digest ?? "", error.message);
  }, [error]);
  return (
    <CalmScreen
      icon={TriangleAlert}
      title="Something went wrong"
      action={
        <button className="btn-primary w-full" onClick={reset}>
          Try again
        </button>
      }
    >
      Sorry about that. Your order is safe. Please try again, or ask a member of staff for help.
    </CalmScreen>
  );
}
