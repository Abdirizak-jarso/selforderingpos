import type { MetadataRoute } from "next";

/** Makes Riverside Coffee installable as an app (a PWA): its own icon, opens full-screen. Served at /manifest.webmanifest. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/staff",
    name: "Riverside Coffee",
    short_name: "Riverside Coffee",
    description: "Riverside Coffee table ordering: waiter board, admin and analytics.",
    start_url: "/staff",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#F5F7FD",
    theme_color: "#0022C2",
    categories: ["business", "food"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // long-press the app icon for quick links
    shortcuts: [
      { name: "Tables (waiter)", short_name: "Tables", url: "/staff/waiter", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Analytics", short_name: "Analytics", url: "/staff/admin/analytics", icons: [{ src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }] },
    ],
  };
}
