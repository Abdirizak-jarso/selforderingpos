import { expect, type Browser, type BrowserContext, type Page, devices } from "@playwright/test";
import { db, resetDb, seedWorld, PINS, type World } from "../helpers/db";

export { db, resetDb, seedWorld, PINS };
export type { World };

export async function freshWorld() {
  await resetDb();
  return seedWorld();
}

/** Small Android phone (Pixel 5 profile, 393x727). */
export const phone = { ...devices["Pixel 5"] };

export async function newCustomer(browser: Browser, baseURL: string): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ ...phone, baseURL });
  return { ctx, page: await ctx.newPage() };
}

export async function newStaff(browser: Browser, baseURL: string, pin: string, landing: RegExp): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await signIn(page, pin, landing);
  return { ctx, page };
}

export async function signIn(page: Page, pin: string, landing?: RegExp) {
  await page.goto("/staff/login");
  for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  if (landing) await expect(page).toHaveURL(landing);
}

export const tableUrl = (w: World, idx = 0) => `/order/${w.tables[idx].qrToken}`;

/** Waiter screen card for a given table number. */
export const tableCard = (page: Page, n: number) => page.locator("article", { has: page.locator(`p:text-is("${n}")`) });

/** Past the intro film: tap "Start ordering" if it is up (it is not when the table already has an order). */
export async function enterMenu(page: Page) {
  const start = page.getByRole("button", { name: "Start self order" });
  await start.click({ timeout: 5_000 }).catch(() => {});
  await dismissRecommendations(page);
}

/**
 * The "Recommended for you" sheet slides up about a second after the menu opens (once per visit) and covers the page until it
 * is closed. Tests that only want the menu wait for it, if it is coming, and close it.
 */
export async function dismissRecommendations(page: Page) {
  const sheet = page.getByTestId("recommendations");
  if (await sheet.waitFor({ state: "visible", timeout: 3_000 }).then(() => true, () => false)) {
    await page.getByRole("button", { name: "See the full menu" }).click();
    await expect(sheet).toHaveCount(0);
  }
}

/** A guest scans the table's code: the menu is there straight away, no waiter step. (The name is kept from the old flow.) */
export async function customerStartAndWait(page: Page, w: World, idx = 0) {
  await page.goto(tableUrl(w, idx));
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
}

export async function orderMilkTea(page: Page, qty = 2) {
  await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
  await page.getByRole("radio", { name: "50%", exact: true }).click();
  await page.getByRole("radio", { name: "Less ice" }).click();
  for (let i = 1; i < qty; i++) await page.getByRole("button", { name: "Increase quantity" }).click();
  await page.getByRole("button", { name: /Add to order/ }).click();
  await page.getByRole("button", { name: /Place your order/ }).click();
  await page.getByRole("button", { name: /Place order ·/ }).click();
}
