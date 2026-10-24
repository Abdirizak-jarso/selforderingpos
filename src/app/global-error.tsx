"use client";

/** Last-resort boundary for errors in the root layout itself (no app styles are guaranteed to load). */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "4rem 1.5rem" }}>
        <h1>Something went wrong</h1>
        <p>Sorry about that. Please try again, or ask a member of staff for help.</p>
        <button onClick={reset} style={{ padding: "0.75rem 1.5rem", fontSize: "1rem" }}>
          Try again
        </button>
      </body>
    </html>
  );
}
