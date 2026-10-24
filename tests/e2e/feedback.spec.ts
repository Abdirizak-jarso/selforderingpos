import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db, tableUrl } from "./helpers";

test("a customer sees the Paybill after ordering, and there is no 'Call a waiter' anywhere", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const a = await newCustomer(browser, baseURL!);

  await customerStartAndWait(a.page, w, 0); // scanning the code shows the menu, no waiter needed
  await expect(a.page.getByRole("button", { name: /call a waiter/i })).toHaveCount(0);
  await orderMilkTea(a.page, 1);
  await expect(a.page.getByRole("heading", { name: /Order received/ })).toBeVisible();

  const pay = a.page.getByRole("region", { name: "How to pay" });
  await expect(pay).toContainText("630640");
  await expect(pay).toContainText("112300");
  await expect(pay).toContainText("KES");
  await expect(a.page.getByRole("button", { name: /call a waiter/i })).toHaveCount(0);

  // the waiter board has no call alerts or badges either
  await expect(waiter.page.getByText(/is calling a waiter/)).toHaveCount(0);
  await a.ctx.close();
  await waiter.ctx.close();
});

test("guests see ratings and published reviews at the bottom of the menu", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const done = await db.order.create({ data: { tableId: w.tables[1].id, status: "PAID", total: 450, paidAt: new Date(), closedAt: new Date() } });
  const other = await db.order.create({ data: { tableId: w.tables[2].id, status: "PAID", total: 450, paidAt: new Date(), closedAt: new Date() } });
  await db.review.create({ data: { orderId: done.id, stars: 5, note: "Best milk tea in town", notePublished: true } });
  await db.review.create({ data: { orderId: other.id, stars: 4, note: "keep this one private", notePublished: false } });

  const a = await newCustomer(browser, baseURL!);
  await customerStartAndWait(a.page, w, 0);
  const reviews = a.page.getByRole("region", { name: "Guest reviews" });
  await reviews.scrollIntoViewIfNeeded();
  await expect(reviews.getByTestId("rating-line")).toContainText("4.5");
  await expect(reviews.getByTestId("rating-line")).toContainText("2 guest ratings");
  await expect(reviews).toContainText("Best milk tea in town");
  await expect(a.page.getByText("keep this one private")).toHaveCount(0);
  await a.ctx.close();
});

test("admin can search the menu for a food item", async ({ browser, baseURL }) => {
  await freshWorld();
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/menu");
  await expect(admin.page.getByText("Classic Matcha").first()).toBeVisible();

  await admin.page.getByRole("searchbox", { name: "Search food items" }).fill("matcha");
  await admin.page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(admin.page).toHaveURL(/q=matcha/);
  await expect(admin.page.getByText("Classic Matcha").first()).toBeVisible();
  await expect(admin.page.getByText("Vanilla Milk Tea")).toHaveCount(0);
  await expect(admin.page.getByRole("status")).toContainText("1 item matching");

  await admin.page.getByRole("searchbox", { name: "Search food items" }).fill("zzzz");
  await admin.page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(admin.page.getByText(/No food items match/)).toBeVisible();

  await admin.page.getByRole("link", { name: "Clear" }).click();
  await expect(admin.page.getByText("Vanilla Milk Tea").first()).toBeVisible();
  await admin.ctx.close();
});

test("a guest can search the menu", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const a = await newCustomer(browser, baseURL!);
  await customerStartAndWait(a.page, w, 0);
  const box = a.page.getByRole("searchbox", { name: "Search the menu" });
  await expect(box).toBeVisible({ timeout: 15_000 });
  await expect(a.page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible();

  await box.fill("matcha");
  await expect(a.page.getByRole("button", { name: /Classic Matcha/ }).first()).toBeVisible();
  await expect(a.page.getByRole("button", { name: /Vanilla Milk Tea/ })).toHaveCount(0);

  await box.fill("zzzz");
  await expect(a.page.getByRole("status")).toContainText("Nothing on the menu matches");

  await a.page.getByRole("button", { name: "Clear search" }).click();
  await expect(a.page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible();
  await a.ctx.close();
  await waiter.ctx.close();
});

test("the guest's progress list shows received, preparing, ready and served, and advances with the order", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const a = await newCustomer(browser, baseURL!);
  await customerStartAndWait(a.page, w, 0);
  await orderMilkTea(a.page, 1);
  const list = a.page.getByRole("list", { name: "Order progress" });
  await expect(list.getByRole("listitem")).toHaveText(["Order received", "Preparing", "Ready", "Served"]);
  await expect(list.getByRole("listitem").first()).toHaveAttribute("aria-current", "step");
  await db.order.updateMany({ data: { status: "PREPARING" } });
  await expect(a.page.getByRole("heading", { name: /being prepared/ })).toBeVisible({ timeout: 15_000 });
  await expect(list.getByRole("listitem").nth(1)).toHaveAttribute("aria-current", "step");
  await db.order.updateMany({ data: { status: "READY" } });
  await expect(list.getByRole("listitem").nth(2)).toHaveAttribute("aria-current", "step", { timeout: 15_000 });
  await a.ctx.close();
  await waiter.ctx.close();
});
