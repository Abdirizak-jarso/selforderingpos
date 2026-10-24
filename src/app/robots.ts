import type { MetadataRoute } from "next";

/**
 * Keeps search engines out of everything except the public landing page: staff and admin screens,
 * the APIs, and the per-table ordering links (a table's link should only ever come from its QR code).
 * Served at /robots.txt.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/staff/", "/order/", "/api/"] }],
  };
}
