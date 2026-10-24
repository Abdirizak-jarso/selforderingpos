import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db } from "./helpers";

test("admin voids an open order by table: it leaves the waiter screen and is logged with its reason", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  const guest = await newCustomer(browser, baseURL!);
  await customerStartAndWait(guest.page, w, 0);
  await orderMilkTea(guest.page, 2);
  await expect(tableCard(waiter.page, 1).getByText(/2 × Vanilla Milk Tea/).first()).toBeVisible({ timeout: 15_000 });

  await admin.page.goto("/staff/admin");
  await admin.page.getByRole("link", { name: "Voids" }).first().click();
  await expect(admin.page.getByRole("heading", { name: "Voids", level: 1 })).toBeVisible();
  const table1 = admin.page.getByRole("region", { name: "Table 1 open orders" });
  await expect(table1.getByText(/2 × Vanilla Milk Tea/)).toBeVisible();
  await table1.getByLabel("Reason for voiding").selectOption("Entered by mistake");
  await table1.getByRole("button", { name: "Void", exact: true }).click();
  await table1.getByRole("button", { name: "Tap again to void" }).click(); // two taps: it cannot be undone

  const log = admin.page.getByRole("region", { name: "Table 1 voided orders" });
  await expect(log).toBeVisible({ timeout: 15_000 });
  await expect(log).toContainText("Entered by mistake");
  await expect(log).toContainText("by Admin");
  await expect(log).toContainText("2 × Vanilla Milk Tea");
  await expect(admin.page.getByRole("region", { name: "Table 1 open orders" })).toHaveCount(0);

  expect((await db.order.findFirstOrThrow()).status).toBe("CANCELLED");
  await expect(waiter.page.getByText("Table 1 — new order")).toHaveCount(0, { timeout: 15_000 });
  for (const c of [guest, admin, waiter]) await c.ctx.close();
});
