import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import manifest from "@/app/manifest";

const pub = (p: string) => resolve(process.cwd(), "public", p);
/** Width and height of a PNG, read from its header. */
function pngSize(file: string) {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString("ascii"), `${file} is not a PNG`).toBe("PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

describe("app (PWA): manifest and icons", () => {
  const m = manifest();

  it("describes an installable app that opens full-screen on the staff area", () => {
    expect(m.name).toBe("Riverside Coffee");
    expect(m.short_name).toBe("Riverside Coffee");
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/staff");
    expect(m.scope).toBe("/");
    expect(m.theme_color?.toLowerCase()).toBe("#0022c2"); // the brand blue
    expect(m.background_color?.toLowerCase()).toBe("#f7f1e8"); // the cream page colour
  });

  it("has the icon sizes browsers require, including a maskable one, and every file exists at the stated size", () => {
    const icons = m.icons ?? [];
    expect(icons.some((i) => i.sizes === "192x192" && (i.purpose ?? "any") === "any")).toBe(true);
    expect(icons.some((i) => i.sizes === "512x512" && (i.purpose ?? "any") === "any")).toBe(true);
    expect(icons.some((i) => i.purpose === "maskable")).toBe(true);
    for (const i of icons) {
      const [w, h] = (i.sizes as string).split("x").map(Number);
      expect(pngSize(pub(i.src.slice(1))), i.src).toEqual([w, h]);
    }
    expect(pngSize(pub("icons/apple-touch-icon.png"))).toEqual([180, 180]);
  });

  it("shortcuts point inside the app", () => {
    for (const s of m.shortcuts ?? []) expect(s.url.startsWith("/staff/")).toBe(true);
  });
});

describe("app (PWA): service worker and offline page", () => {
  const sw = readFileSync(pub("sw.js"), "utf8");

  it("is valid JavaScript", () => {
    expect(() => new Function(sw)).not.toThrow();
  });

  it("never touches anything but plain GETs of its own files, and never stores live data (guards that must not be removed)", () => {
    expect(sw).toContain('request.method !== "GET"'); // orders, payments, sign-in: untouched
    expect(sw).toContain('url.pathname.startsWith("/api/")'); // live tables / orders / sales: always the network
    expect(sw).toContain("self.location.origin"); // other websites untouched
    expect(sw).toContain('request.mode === "navigate"'); // pages: network first, offline page only on failure
  });

  it("the offline page is self-contained (no network needed to show it) and says what to do", () => {
    const html = readFileSync(pub("offline.html"), "utf8");
    expect(html).toMatch(/You.{1,8}re offline/);
    expect(html).toContain("Try again");
    expect(html).not.toMatch(/(src|href)=["']https?:/); // nothing fetched from the internet
    expect(html).not.toMatch(/<link[^>]+stylesheet/); // styles are inline
  });
});
