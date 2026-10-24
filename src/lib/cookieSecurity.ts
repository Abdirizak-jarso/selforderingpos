import "server-only";
import { headers } from "next/headers";

/**
 * Whether a cookie should be marked `Secure`. Decided by the protocol the visitor actually used,
 * not by NODE_ENV: the README's shop-Wi-Fi setup runs `npm start` over plain http://192.168.x.x,
 * and browsers silently drop a `Secure` cookie set from an http page (nobody could sign in or join a table).
 * Behind https (Vercel, a reverse proxy) `x-forwarded-proto` is "https", or PUBLIC_BASE_URL is an https URL.
 */
export function cookieSecure(): boolean {
  const proto = headers().get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (proto) return proto === "https";
  return (process.env.PUBLIC_BASE_URL ?? "").startsWith("https://");
}
