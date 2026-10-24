import { test, expect, type Page } from "@playwright/test";
import { freshWorld, newStaff, PINS, db, type World } from "./helpers";
import { seedAnalyticsData } from "../helpers/analyticsSeed";

const OFFSET = 3 * 3600_000;
const DAY = 86400_000;
const kes = (n: number) => `KES ${n.toLocaleString("en-KE")}`;

/** Independent of the app's own analytics code: plain database totals for the last `days` Nairobi days. */
async function expected(days: number) {
  const end = new Date(Math.floor((Date.now() + OFFSET) / DAY) * DAY - OFFSET + DAY);
  const start = new Date(end.getTime() - days * DAY);
  const paid = { status: "PAID" as const, paidAt: { gte: start, lt: end } };
  const [o, items, cancelled, reviews] = await Promise.all([
    db.order.aggregate({ where: paid, _sum: { total: true }, _count: true }),
    db.orderItem.aggregate({ where: { order: paid }, _sum: { quantity: true } }),
    db.order.aggregate({ where: { status: "CANCELLED", closedAt: { gte: start, lt: end } }, _count: true, _sum: { total: true } }),
    db.review.aggregate({ where: { createdAt: { gte: start, lt: end } }, _count: true, _avg: { stars: true } }),
  ]);
  const revenue = o._sum.total ?? 0;
  return { revenue, orders: o._count, avg: o._count ? Math.round(revenue / o._count) : 0, items: items._sum.quantity ?? 0, cancelled: cancelled._count, reviews: reviews._count, avgStars: reviews._avg.stars ?? 0 };
}

let w: World;
test.beforeEach(async () => {
  w = await freshWorld();
});

const open = async (page: Page, range = "30d") => {
  await page.goto(`/staff/admin/analytics?range=${range}`);
  await expect(page.getByRole("heading", { name: "Analytics" })).toBeVisible();
};

test.describe("admin analytics", () => {
  test("the headline numbers match the database for every period, and the period buttons work", async ({ browser, baseURL }) => {
    await seedAnalyticsData(w);
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    const periods: [string, string, number][] = [["today", "Today", 1], ["7d", "7 days", 7], ["30d", "30 days", 30], ["90d", "90 days", 90]];
    for (const [key, label, days] of periods) {
      const exp = await expected(days);
      await admin.page.goto("/staff/admin/analytics");
      await admin.page.getByRole("navigation", { name: "Choose a period" }).getByRole("link", { name: label, exact: true }).click();
      await expect(admin.page).toHaveURL(new RegExp(`range=${key}`));
      await expect(admin.page.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
      if (exp.orders === 0 && exp.cancelled === 0) {
        await expect(admin.page.getByText("No paid orders in this period")).toBeVisible();
        continue;
      }
      // (with no paid orders but some cancelled ones, the page shows the figures: zeros plus the cancelled count)
      await expect(admin.page.getByTestId("kpi-revenue")).toHaveText(kes(exp.revenue));
      await expect(admin.page.getByTestId("kpi-orders")).toHaveText(exp.orders.toLocaleString("en-KE"));
      await expect(admin.page.getByTestId("kpi-avg")).toHaveText(kes(exp.avg));
      await expect(admin.page.getByTestId("kpi-items")).toHaveText(exp.items.toLocaleString("en-KE"));
      await expect(admin.page.getByTestId("kpi-cancelled")).toHaveText(String(exp.cancelled));
      if (exp.reviews) await expect(admin.page.getByTestId("kpi-rating")).toContainText(exp.avgStars.toFixed(1));
    }
    await admin.ctx.close();
  });

  test("every chart adds up to the headline revenue and order count (the tables behind the charts agree)", async ({ browser, baseURL }) => {
    await seedAnalyticsData(w);
    const exp = await expected(30);
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    await open(admin.page, "30d");
    for (const s of await admin.page.locator("details > summary", { hasText: "View as table" }).all()) await s.click();
    const num = (t: string) => Number(t.replace(/[^\d.-]/g, ""));
    const table = (heading: string) => admin.page.locator("section", { has: admin.page.getByRole("heading", { name: heading, exact: true }) }).locator("table").first();
    const col = async (t: ReturnType<typeof table>, i: number) => (await t.locator(`tbody tr td:nth-child(${i})`).allInnerTexts()).map(num);
    const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

    const day = table("Revenue by day");
    expect(sum(await col(day, 3)), "daily revenue").toBe(exp.revenue);
    expect(sum(await col(day, 2)), "daily orders").toBe(exp.orders);
    expect(await day.locator("tbody tr").count(), "one row for every day").toBe(30);
    expect(num(await day.locator("tfoot td:nth-child(3)").innerText())).toBe(exp.revenue);

    expect(sum(await col(table("Sales by category"), 3)), "category revenue").toBe(exp.revenue);
    expect(sum(await col(table("Best sellers"), 4)), "item revenue").toBe(exp.revenue);
    expect(sum(await col(table("Best sellers"), 3)), "items sold").toBe(exp.items);
    expect(sum(await col(table("Revenue by table"), 3)), "table revenue").toBe(exp.revenue);

    const heat = table("Busiest times");
    let cells = 0;
    for (let c = 2; c <= 8; c++) cells += sum(await col(heat, c));
    expect(cells, "orders in the busiest-times grid").toBe(exp.orders);
    await admin.ctx.close();
  });

  test("the charts have the right shape, and every mark answers hover and keyboard focus", async ({ browser, baseURL }) => {
    await seedAnalyticsData(w);
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    const page = admin.page;
    await open(page, "30d");
    const group = (name: string) => page.getByRole("group", { name });
    await expect(group("Revenue by day").getByRole("img")).toHaveCount(30);
    await expect(group("Orders by weekday and hour").getByRole("img")).toHaveCount(7 * 24);
    expect(await group("Best selling items").getByRole("img").count()).toBeLessThanOrEqual(8);
    expect(await group("Share of revenue by category").getByRole("img").count()).toBeLessThanOrEqual(6);
    await expect(group("Ratings").getByRole("img")).toHaveCount(5);

    // hover
    const bar = group("Revenue by day").getByRole("img").nth(20);
    await bar.hover();
    await expect(page.getByRole("tooltip")).toContainText("KES");
    await page.mouse.move(0, 0);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    // keyboard
    await group("Orders by weekday and hour").getByRole("img").nth(12 * 7 + 1).focus();
    await expect(page.getByRole("tooltip")).toContainText(/order/);
    await group("Share of revenue by category").getByRole("img").first().focus();
    await expect(page.getByRole("tooltip")).toContainText("KES");
    await expect(page.getByTestId("busiest-summary")).toContainText("Busiest hour");
    await admin.ctx.close();
  });

  test("names from the menu are shown as text, never run as code", async ({ browser, baseURL }) => {
    await seedAnalyticsData(w, { days: 10 });
    const payload = `<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script>`;
    const o = await db.order.create({ data: { tableId: w.tables[0].id, seatingId: "xss", status: "PAID", total: 99999, createdAt: new Date(Date.now() - 7200_000), paidAt: new Date(Date.now() - 3600_000), closedAt: new Date(Date.now() - 3000_000) } });
    await db.orderItem.create({ data: { orderId: o.id, menuItemId: null, name: payload, unitPrice: 99999, quantity: 1, selectedOptions: {} } });
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    await open(admin.page, "30d");
    // it sold once, so it is not among the best sellers shown as bars; it is in the full item table behind them
    await admin.page.locator("section", { has: admin.page.getByRole("heading", { name: "Best sellers", exact: true }) }).locator("summary").click();
    await expect(admin.page.getByText("<img src=x", { exact: false }).first()).toBeVisible();
    expect(await admin.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    expect(await admin.page.locator('img[src="x"]').count()).toBe(0);
    await admin.ctx.close();
  });

  test("a quiet period shows a friendly message instead of empty charts", async ({ browser, baseURL }) => {
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    await open(admin.page, "7d");
    await expect(admin.page.getByText("No paid orders in this period")).toBeVisible();
    await expect(admin.page.getByRole("group", { name: "Revenue by day" })).toHaveCount(0);
    await admin.ctx.close();
  });

  test("on a small phone nothing scrolls sideways and the controls are big enough to tap", async ({ browser, baseURL }) => {
    await seedAnalyticsData(w);
    const ctx = await browser.newContext({ baseURL: baseURL!, viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    await page.goto("/staff/login");
    for (const d of PINS.ADMIN) await page.getByRole("button", { name: d, exact: true }).click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/staff\/admin/);
    await open(page, "30d");
    expect(await page.evaluate(() => document.documentElement.scrollWidth), "page wider than the 320px screen").toBeLessThanOrEqual(321);
    for (const link of await page.getByRole("navigation", { name: "Choose a period" }).getByRole("link").all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    }
    for (const s of await page.locator("summary").all()) expect((await s.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await ctx.close();
  });

  test("only admins can open it, and it is in the admin menu", async ({ browser, baseURL }) => {
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
    await waiter.page.goto("/staff/admin/analytics");
    await expect(waiter.page).toHaveURL(/\/staff\/login/);
    await waiter.ctx.close();
    const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
    await admin.page.goto("/staff/admin");
    await admin.page.getByRole("navigation", { name: "Admin sections" }).getByRole("link", { name: "Analytics" }).first().click();
    await expect(admin.page).toHaveURL(/\/staff\/admin\/analytics/);
    await admin.ctx.close();
  });
});
