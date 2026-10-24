import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { freshWorld, newStaff, PINS } from "./helpers";

// This file needs the service worker (it is blocked in the other tests).
test.use({ serviceWorkers: "allow" });

test.beforeEach(async () => {
  await freshWorld();
});

/** Load a page until the service worker is installed AND controlling it. */
async function controlled(page: Page) {
  await page.goto("/staff/login");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller), { message: "the service worker never took control" }).toBe(true);
}

test.describe("app (PWA): installable", () => {
  test("the manifest, icons and head tags are in place", async ({ page }) => {
    await page.goto("/staff/login");
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    expect(href).toBe("/manifest.webmanifest");
    const res = await page.request.get(href!);
    expect(res.status()).toBe(200);
    const m = await res.json();
    expect(m).toMatchObject({ name: "Riverside Coffee", display: "standalone", start_url: "/staff", theme_color: "#0022C2" });
    for (const icon of m.icons) {
      const r = await page.request.get(icon.src);
      expect(r.status(), icon.src).toBe(200);
      expect(r.headers()["content-type"], icon.src).toContain("image/png");
    }
    expect(await page.locator('meta[name="theme-color"]').first().getAttribute("content")).toBe("#0022C2");
    expect(await page.locator('link[rel="apple-touch-icon"]').getAttribute("href")).toContain("apple-touch-icon.png");
    expect(await page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').count()).toBeGreaterThan(0);
  });

  test("the service worker file is served fresh (never from a stale cache)", async ({ page }) => {
    const res = await page.request.get("/sw.js");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("javascript");
    expect(res.headers()["cache-control"]).toMatch(/no-cache|no-store/);
  });

  test("the service worker registers and takes control of the page", async ({ page }) => {
    await controlled(page);
    const scope = await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope);
    expect(scope).toMatch(/\/$/);
  });

  test("an Install app button appears when the browser offers to install, uses the offer once, and goes away", async ({ browser, baseURL }) => {
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
    const page = waiter.page;
    await expect(page.getByRole("button", { name: "Install app" })).toHaveCount(0); // nothing to install yet
    const offer = () =>
      page.evaluate(() => {
        const w = window as unknown as { __prompted?: number };
        w.__prompted = 0;
        const e = new Event("beforeinstallprompt", { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
        e.prompt = async () => void (w.__prompted = (w.__prompted ?? 0) + 1);
        e.userChoice = Promise.resolve({ outcome: "accepted" });
        window.dispatchEvent(e);
      });
    const button = page.getByRole("button", { name: "Install app" });
    // the browser's offer can arrive before the page has finished loading: keep offering until the page is listening
    await expect.poll(async () => {
      await offer();
      return button.count();
    }, { message: "no Install app button appeared" }).toBe(1);
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height + 10, "tap target").toBeGreaterThanOrEqual(43.5); // 36px + the 5px extra hit area top and bottom
    await button.click();
    expect(await page.evaluate(() => (window as unknown as { __prompted?: number }).__prompted)).toBe(1);
    await expect(button, "an install offer can only be used once").toHaveCount(0);
    // once installed it never shows again
    await offer();
    await expect(page.getByRole("button", { name: "Install app" })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(page.getByRole("button", { name: "Install app" })).toHaveCount(0);
    await waiter.ctx.close();
  });

  test("Admin → Settings explains how to install on Android, iPhone and a computer", async ({ browser, baseURL }) => {
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    await admin.page.goto("/staff/admin/settings");
    const card = admin.page.getByRole("region", { name: "Install Riverside Coffee as an app" });
    await expect(card).toBeVisible();
    await expect(card.getByText(/Install app/).first()).toBeVisible();
    await expect(card.getByText(/Add to Home Screen/)).toBeVisible();
    await expect(card.getByText(/install icon/)).toBeVisible();
    await admin.ctx.close();
  });
});

test.describe("app (PWA): offline behaviour is safe", () => {
  const goOffline = (ctx: BrowserContext) => ctx.setOffline(true);

  test("with no connection a page shows a friendly offline screen, and comes back by itself when the connection returns", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await controlled(page);
    await goOffline(ctx);
    await page.goto("/staff/login");
    await expect(page.getByRole("heading", { name: /You.re offline/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await ctx.setOffline(false); // the offline page notices the connection is back and reloads by itself
    await expect(page.getByRole("heading", { name: "Staff sign in" })).toBeVisible({ timeout: 15_000 });
    await ctx.close();
  });

  test("live data is NEVER served from a stored copy: offline, the data request simply fails", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await controlled(page);
    const get = () => page.evaluate(() => fetch("/api/health", { cache: "no-store" }).then((r) => `served:${r.status}`).catch(() => "failed"));
    expect(await get()).toBe("served:200"); // online: fine (and it is now "seen" once)
    await goOffline(ctx);
    expect(await get(), "a stored copy of live data was served while offline").toBe("failed");
    await ctx.close();
  });

  test("a page that was open before is not served from a stored copy either (a stale table is worse than nothing)", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await controlled(page);
    await page.goto("/"); // the landing page, visited online
    await goOffline(ctx);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /You.re offline/ })).toBeVisible();
    await ctx.close();
  });

  test("the app's own icons are kept and open instantly offline", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await controlled(page);
    await goOffline(ctx);
    const ok = await page.evaluate(() => fetch("/icons/icon-192.png").then((r) => r.ok).catch(() => false));
    expect(ok, "the icon was not kept for offline use").toBe(true);
    await ctx.close();
  });

  test("an order or a payment is never sent through the service worker (it is not even given the chance to fail quietly)", async ({ browser, baseURL }) => {
    const ctx = await browser.newContext({ baseURL: baseURL!, serviceWorkers: "allow" });
    const page = await ctx.newPage();
    await controlled(page);
    await goOffline(ctx);
    // a POST while offline must fail loudly, never be answered from anywhere
    const result = await page.evaluate(() => fetch("/staff/login", { method: "POST", body: "x" }).then((r) => `answered:${r.status}`).catch(() => "failed"));
    expect(result).toBe("failed");
    await ctx.close();
  });
});
