import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, tableUrl, enterMenu, orderMilkTea, db } from "./helpers";
test("intro plays again after the table is released", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const g = await newCustomer(browser, baseURL!);
  await g.page.goto(tableUrl(w, 0));
  await enterMenu(g.page);
  await orderMilkTea(g.page, 1);
  await expect(g.page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 15_000 });
  // table released: its orders and seating go away
  await db.order.deleteMany({});
  await g.page.goto(tableUrl(w, 0));
  await expect(g.page.getByTestId("intro")).toBeVisible({ timeout: 15_000 });
});
