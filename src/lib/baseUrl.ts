import "server-only";
import { headers } from "next/headers";

/**
 * Origin encoded into table QR codes. PUBLIC_BASE_URL wins when set (use your real domain
 * or LAN address); otherwise we use the address the admin is currently browsing from.
 */
export function publicBaseUrl(): string {
  const env = process.env.PUBLIC_BASE_URL?.trim();
  if (env) return env.replace(/\/$/, "");
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || /^\d/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}
