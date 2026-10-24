import { test, expect, type Locator, type Page } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db, tableUrl, type World } from "./helpers";
import { claimTableDb } from "./dbHelpers";

let w: World;
test.beforeEach(async () => {
  w = await freshWorld();
});

const css = (loc: Locator, prop: string) => loc.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
const menuRow = (page: Page) => page.getByRole("button", { name: /Vanilla Milk Tea/ }).first();

async function onMenu(page: Page) {
  await customerStartAndWait(page, w, 0);
  await expect(menuRow(page)).toBeVisible({ timeout: 15_000 });
}

test.describe("motion: guest", () => {
  test("the cart bar rises in and its count bumps each time an item is added", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await onMenu(page);
    await expect(page.getByTestId("cart-count")).toHaveCount(0); // no bar before anything is added
    for (const expected of ["1", "2"]) {
      await menuRow(page).click();
      await page.getByRole("button", { name: /Add to order/ }).click();
      const count = page.getByTestId("cart-count");
      await expect(count).toHaveText(expected);
      expect(await css(count, "animation-name"), "count did not bump").toContain("bump");
    }
    expect(await css(page.getByTestId("cart-count").locator("xpath=ancestor::div[contains(@class,'fixed')][1]"), "animation-name")).toContain("bar-in");
    await ctx.close();
  });

  test("'Order received' shows a check mark that draws itself, and the page fades in", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await onMenu(page);
    await orderMilkTea(page, 1);
    const check = page.getByTestId("success-check");
    await expect(check).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible();
    expect(await css(check.locator("path"), "animation-name")).toContain("draw-check");
    // once drawn, the tick is fully visible
    await expect.poll(() => css(check.locator("path"), "stroke-dashoffset")).toMatch(/^0(px)?$/);
    // a later status has no check mark
    const order = await db.order.findFirstOrThrow();
    await db.order.update({ where: { id: order.id }, data: { status: "PREPARING" } });
    await expect(page.getByRole("heading", { name: /being prepared/ })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("success-check")).toHaveCount(0);
    await ctx.close();
  });

  test("the order list shows every step, and the current step's dot pops in when it becomes the current step", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await onMenu(page);
    await orderMilkTea(page, 1);
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("list", { name: "Order progress" }).getByRole("listitem")).toHaveText(["Order received", "Preparing", "Ready", "Served"]);
    expect(await css(page.getByTestId("timeline-dot-active"), "animation-name")).toContain("dot-pop");
    await ctx.close();
  });
});

test.describe("motion: waiter", () => {
  test("loading shows placeholder cards, then the tables", async ({ browser, baseURL }) => {
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
    await waiter.page.route("**/api/staff/waiter", async (r) => {
      await new Promise((res) => setTimeout(res, 2500));
      await r.continue();
    });
    await waiter.page.reload();
    await expect(waiter.page.getByTestId("skeleton").first()).toBeVisible();
    expect(await css(waiter.page.getByTestId("skeleton").first().locator(".skeleton").first(), "animation-name")).toContain("shimmer");
    await expect(tableCard(waiter.page, 1)).toBeVisible({ timeout: 15_000 });
    await expect(waiter.page.getByTestId("skeleton")).toHaveCount(0);
    await waiter.page.unrouteAll({ behavior: "ignoreErrors" });
    await waiter.ctx.close();
  });

  test("buttons show a spinner while the server works, then return to normal", async ({ browser, baseURL }) => {
    await claimTableDb(w, 0);
    await db.order.create({ data: { tableId: w.tables[0].id, seatingId: "spin", total: 450, status: "PLACED", items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } } });
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
    const button = tableCard(waiter.page, 1).getByRole("button", { name: "Start preparing" });
    await expect(button).toBeVisible({ timeout: 15_000 });
    await waiter.page.route(/\/staff\/waiter/, async (r) => {
      if (r.request().method() === "POST") await new Promise((res) => setTimeout(res, 1800)); // a slow server action
      await r.continue();
    });
    await button.click();
    await expect(tableCard(waiter.page, 1).locator("[data-spinner]").first()).toBeVisible();
    await expect.poll(async () => (await db.order.findFirstOrThrow()).status, { timeout: 15_000 }).toBe("PREPARING");
    await expect(tableCard(waiter.page, 1).locator("[data-spinner]")).toHaveCount(0, { timeout: 15_000 });
    await waiter.page.unrouteAll({ behavior: "ignoreErrors" });
    await waiter.ctx.close();
  });

  test("a new order slides in with a highlight and its table card glows for a few seconds", async ({ browser, baseURL }) => {
    await claimTableDb(w, 0);
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
    await expect(tableCard(waiter.page, 1)).toBeVisible({ timeout: 15_000 });
    await expect(tableCard(waiter.page, 1)).not.toHaveAttribute("data-fresh", "true");
    await db.order.create({ data: { tableId: w.tables[0].id, seatingId: "glow", total: 450, status: "PLACED", items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } } });
    const card = tableCard(waiter.page, 1);
    await expect(card).toHaveAttribute("data-fresh", "true", { timeout: 15_000 });
    expect(await css(card, "animation-name")).toContain("card-glow");
    const banner = waiter.page.locator("div").filter({ hasText: "Table 1 — new order" }).filter({ has: waiter.page.getByRole("button", { name: "Start preparing" }) }).last();
    expect(await css(banner, "animation-name")).toContain("highlight");
    await expect(card).not.toHaveAttribute("data-fresh", "true", { timeout: 12_000 }); // the glow is only for a moment
    await waiter.ctx.close();
  });
});

test.describe("motion: reduced motion is respected", () => {
  test("with 'reduce motion' on, nothing repeats or lingers and the end states are shown", async ({ browser, baseURL }) => {
    // normal motion first: the skeleton shimmer repeats forever
    const normal = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
    await normal.page.route("**/api/staff/waiter", async (r) => {
      await new Promise((res) => setTimeout(res, 2000));
      await r.continue();
    });
    await normal.page.reload();
    const shimmer = normal.page.getByTestId("skeleton").first().locator(".skeleton").first();
    await expect(shimmer).toBeVisible();
    expect(await css(shimmer, "animation-iteration-count")).toBe("infinite");
    await normal.page.unrouteAll({ behavior: "ignoreErrors" });
    await normal.ctx.close();

    // reduced motion: the same element must not loop (a 0.01ms loop would strobe), and durations collapse
    const ctx = await browser.newContext({ baseURL: baseURL!, reducedMotion: "reduce", viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto("/staff/login");
    for (const d of PINS.WAITER) await page.getByRole("button", { name: d, exact: true }).click();
    await page.route("**/api/staff/waiter", async (r) => {
      await new Promise((res) => setTimeout(res, 2000));
      await r.continue();
    });
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/staff\/waiter/);
    const sk = page.getByTestId("skeleton").first().locator(".skeleton").first();
    if (await sk.count()) {
      expect(await css(sk, "animation-iteration-count")).toBe("1");
      expect(parseFloat(await css(sk, "animation-duration"))).toBeLessThan(0.001);
    }
    await page.unrouteAll({ behavior: "ignoreErrors" });

    // a guest's check mark is shown fully drawn straight away
    const cust = await browser.newContext({ baseURL: baseURL!, reducedMotion: "reduce", viewport: { width: 393, height: 727 } });
    const phone = await cust.newPage();
    await onMenu(phone);
    await orderMilkTea(phone, 1);
    const path = phone.getByTestId("success-check").locator("path");
    await expect(path).toBeVisible({ timeout: 20_000 });
    await expect.poll(() => css(path, "stroke-dashoffset"), { timeout: 3000 }).toMatch(/^0(px)?$/);
    expect(await css(phone.getByTestId("success-check"), "animation-iteration-count")).toBe("1");
    expect(parseFloat(await css(path, "animation-delay"))).toBe(0); // no waiting before the end state
    await cust.close();
    await ctx.close();
    void tableUrl;
  });
});
