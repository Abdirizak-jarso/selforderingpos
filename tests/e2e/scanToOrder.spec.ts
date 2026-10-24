import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, orderMilkTea, PINS, db, tableUrl, enterMenu } from "./helpers";

test("scan the code, see the menu, order: it reaches the waiter with nobody claiming anything first", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await expect(tableCard(waiter.page, 1).getByText("Available")).toBeVisible();

  // the guest scans: the menu is the first thing they see, no welcome or waiting screen in between
  const guest = await newCustomer(browser, baseURL!);
  await guest.page.goto(tableUrl(w, 0));
  await enterMenu(guest.page);
  await expect(guest.page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  await expect(guest.page.getByRole("button", { name: "Start your order" })).toHaveCount(0);
  await expect(guest.page.getByText(/Waiting for a waiter/)).toHaveCount(0);
  // just looking changes nothing on the waiter's side
  await expect(tableCard(waiter.page, 1).getByText("Available")).toBeVisible();
  expect(await db.table.count({ where: { status: "CLAIMED" } })).toBe(0);

  // they order; it lands on the waiter's board with the options, and the table shows as taken
  await orderMilkTea(guest.page, 2);
  await expect(guest.page.getByRole("heading", { name: /Order received/ })).toBeVisible();
  await expect(waiter.page.getByText("Table 1 — new order")).toBeVisible({ timeout: 15_000 });
  await expect(waiter.page.getByText(/2 × Vanilla Milk Tea/).first()).toBeVisible();
  await expect(tableCard(waiter.page, 1).getByText(/Sugar: 50%/)).toBeVisible();
  await expect(tableCard(waiter.page, 1).getByText("Available")).toHaveCount(0);

  // the waiter works the order and the guest follows along
  await waiter.page.getByRole("button", { name: "Start preparing" }).first().click();
  await expect(guest.page.getByRole("heading", { name: /being prepared/ })).toBeVisible({ timeout: 15_000 });
  await guest.ctx.close();
  await waiter.ctx.close();
});

test("a table in use: the next person to scan sees the menu and the table's orders, and can add to them", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const first = await newCustomer(browser, baseURL!);
  await first.page.goto(tableUrl(w, 0));
  await enterMenu(first.page);
  await orderMilkTea(first.page, 1);
  await expect(first.page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 15_000 });

  const second = await newCustomer(browser, baseURL!);
  await second.page.goto(tableUrl(w, 0));
  await enterMenu(second.page);
  await expect(second.page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 15_000 });
  await second.page.getByRole("button", { name: "Order more" }).click();
  await expect(second.page.getByRole("button", { name: /Classic Matcha/ }).first()).toBeVisible();
  await first.ctx.close();
  await second.ctx.close();
});
