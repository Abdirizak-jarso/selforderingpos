import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db, tableUrl, enterMenu } from "./helpers";

test("a guest orders again, a friend joins without approval, and one receipt covers everything", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const url = baseURL!;
  const waiter = await newStaff(browser, url, PINS.WAITER, /\/staff\/waiter/);

  const a = await newCustomer(browser, url);
  await customerStartAndWait(a.page, w, 0);
  await tableCard(waiter.page, 1).getByRole("button", { name: "Claim table" }).click();
  await expect(a.page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });

  // first order, then back to the menu for a second one
  await orderMilkTea(a.page, 1); // 450
  await expect(a.page.getByRole("heading", { name: /Order received/ })).toBeVisible();
  await a.page.getByRole("button", { name: "Order more" }).click();
  await a.page.getByRole("button", { name: /Espresso/ }).first().click();
  await a.page.getByRole("button", { name: /Add to order/ }).click();
  await a.page.getByRole("button", { name: /Place your order/ }).click();
  await a.page.getByRole("button", { name: /Place order ·/ }).click();
  await expect(a.page.getByText("Order 2")).toBeVisible({ timeout: 15_000 });
  await expect(a.page.getByText("Order 1")).toBeVisible();
  await expect(a.page.getByText("Total so far").locator("..")).toContainText("700");
  await expect(a.page.getByRole("region", { name: "How to pay" })).toContainText("700");

  // "My order" and "Order more" are both reachable
  await a.page.getByRole("button", { name: "Order more" }).click();
  await expect(a.page.getByRole("button", { name: "My order" })).toBeVisible();
  await a.page.getByRole("button", { name: "My order" }).click();
  await expect(a.page.getByText("Total so far")).toBeVisible();

  // a friend scans the same code and can order straight away
  const friend = await newCustomer(browser, url);
  await friend.page.goto(tableUrl(w, 0));
  await enterMenu(friend.page);
  await expect(friend.page.getByText("Total so far")).toBeVisible({ timeout: 15_000 }); // joins by itself and sees the table's orders
  await expect(waiter.page.getByText(/another phone wants to join/)).toHaveCount(0);
  await friend.page.getByRole("button", { name: "Order more" }).click();
  await expect(friend.page.getByRole("button", { name: /Classic Matcha/ }).first()).toBeVisible();

  // the waiter sees both orders on one card, with the table total
  const card = tableCard(waiter.page, 1);
  await expect(card.getByText("Order 1")).toBeVisible({ timeout: 15_000 });
  await expect(card.getByText("Order 2")).toBeVisible();
  await expect(card.getByText(/Table total/)).toContainText("700");

  // serve everything, then one receipt covers both orders and releases the table
  await db.order.updateMany({ data: { status: "SERVED" } });
  await expect(card.getByRole("button", { name: "Print receipt" })).toBeVisible({ timeout: 15_000 });
  await card.getByRole("button", { name: "Print receipt" }).click();
  await card.getByRole("button", { name: /Tap again: guest paid/ }).click();
  await expect(waiter.page).toHaveURL(/\/staff\/receipt\//, { timeout: 15_000 });
  const receipt = waiter.page.locator("main");
  await expect(receipt).toContainText("Vanilla Milk Tea");
  await expect(receipt).toContainText("Espresso");
  await expect(receipt).toContainText("700");
  expect(await db.order.count({ where: { status: "PAID" } })).toBe(2);

  for (const c of [a, friend, waiter]) await c.ctx.close();
});
