import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db, tableUrl, enterMenu } from "./helpers";

const menuVisible = (page: import("@playwright/test").Page) => page.getByRole("button", { name: /Vanilla Milk Tea/ }).first();

test("C. a second phone joins without approval; a finished party's phone cannot see the next party's orders", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const url = baseURL!;
  const waiter = await newStaff(browser, url, PINS.WAITER, /\/staff\/waiter/);

  // Party A scans and orders: no waiter step
  const a = await newCustomer(browser, url);
  await customerStartAndWait(a.page, w, 0);
  await orderMilkTea(a.page, 1);
  await expect(a.page.getByRole("heading", { name: /Order received/ })).toBeVisible();

  // A friend's phone at the same table: it joins by itself and shows the same order
  const friend = await newCustomer(browser, url);
  await friend.page.goto(tableUrl(w, 0));
  await enterMenu(friend.page);
  await expect(friend.page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 15_000 });
  await expect(waiter.page.getByText(/another phone wants to join/)).toHaveCount(0);

  // the order runs to payment
  await waiter.page.getByRole("button", { name: "Start preparing" }).first().click();
  await tableCard(waiter.page, 1).getByRole("button", { name: "Mark ready" }).click();
  await waiter.page.getByRole("button", { name: "Mark served" }).first().click();
  await tableCard(waiter.page, 1).getByRole("button", { name: "Confirm payment received" }).click();
  await waiter.page.getByRole("button", { name: "Tap again: payment received" }).click();
  await tableCard(waiter.page, 1).getByRole("button", { name: "Clear table" }).click({ timeout: 20_000 });

  // Party B's brand-new phone scans and orders; only B's order reaches the waiter board
  const b = await newCustomer(browser, url);
  await customerStartAndWait(b.page, w, 0);
  await orderMilkTea(b.page, 1);
  await expect(b.page.getByRole("heading", { name: /Order received/ })).toBeVisible();
  expect(await db.order.count({ where: { closedAt: null } })).toBe(1);

  // Party A's phone is still open: it stays on its own finished visit and never shows B's order
  await a.page.reload();
  await expect(a.page.getByRole("heading", { name: /How was everything|Thank you/ })).toBeVisible({ timeout: 15_000 });
  await expect(a.page.getByText("Total so far")).toHaveCount(0);

  for (const c of [a, b, friend, waiter]) await c.ctx.close();
});

test("C. waiter can cancel an order from the table card; the guest can order again", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const url = baseURL!;
  const waiter = await newStaff(browser, url, PINS.WAITER, /\/staff\/waiter/);
  const a = await newCustomer(browser, url);
  await customerStartAndWait(a.page, w, 0);
  await orderMilkTea(a.page, 1);
  await expect(a.page.getByRole("heading", { name: /Order received/ })).toBeVisible();

  // cancel (two taps: confirm); it lives in the card's "More" menu
  const card = tableCard(waiter.page, 1);
  await expect(card.getByRole("button", { name: "Cancel order" })).toHaveCount(0);
  await card.getByRole("button", { name: "More" }).click();
  await card.getByRole("button", { name: "Cancel order" }).click();
  await card.getByRole("button", { name: /Tap again to cancel/ }).click();
  await expect.poll(async () => (await db.order.findFirstOrThrow()).status, { timeout: 15_000 }).toBe("CANCELLED");
  await enterMenu(a.page); // the intro film plays again for a fresh start
  await expect(menuVisible(a.page)).toBeVisible({ timeout: 15_000 }); // the party may order again
  await a.ctx.close();
  await waiter.ctx.close();
});
