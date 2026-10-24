const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" }, // stops the staff/admin screens being framed (clickjacking)
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Playwright tests run their own dev server with NEXT_DIST_DIR=.next-e2e so they can never
  // overwrite the folder your own `npm run dev` is using.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // Uploaded menu photos are shrunk in the browser first (a few hundred KB); this leaves room for the form around them.
  experimental: { instrumentationHook: true, serverActions: { bodySizeLimit: "3mb" } },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // photos and icons never change under the same name, so phones keep them instead of re-checking on every visit
      ...["menu", "media", "icons"].map((dir) => ({ source: `/${dir}/:path*`, headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }] })),
      // the service worker file is re-checked on every visit, so a fix reaches everyone quickly
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }, { key: "Content-Type", value: "application/javascript; charset=utf-8" }, { key: "Service-Worker-Allowed", value: "/" }] },
      { source: "/manifest.webmanifest", headers: [{ key: "Cache-Control", value: "public, max-age=3600" }] },
    ];
  },
};

export default nextConfig;
