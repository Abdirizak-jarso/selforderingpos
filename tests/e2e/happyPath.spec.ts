import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db } from "./helpers";

test("A. full flow across customer phone, waiter and admin — twice on the same table", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const url = baseURL!;
  const waiter = await newStaff(browser, url, PINS.WAITER, /\/staff\/waiter/);
  const admin = await newStaff(browser, url, PINS.ADMIN, /\/staff\/admin/);

  for (const round of [1, 2]) {
    const cust = await newCustomer(browser, url); // a brand-new phone each round
    await test.step(`round ${round}: scan the code and the menu is right there`, async () => {
      await customerStartAndWait(cust.page, w, 0);
    });

    await test.step("customer orders with options", async () => {
      await orderMilkTea(cust.page, 2);
      await expect(cust.page.getByRole("heading", { name: /Order received/ })).toBeVisible();
    });

    await test.step("waiter gets a new-order alert (with options), starts preparing, marks ready", async () => {
      const enable = waiter.page.getByRole("button", { name: "Tap to enable sound" });
      if (round === 1) await enable.click(); // audio needs one user gesture
      else await waiter.page.mouse.click(4, 4); // after the page reloads (receipt, back) the first tap anywhere turns the saved "Sound on" back on
      await expect(waiter.page.getByRole("button", { name: "Sound on" })).toBeVisible();
      await expect(waiter.page.getByText("Table 1 — new order")).toBeVisible({ timeout: 15_000 });
      // the order itself (items and options) is in the alert and already open on the table card: nothing to click
      await expect(waiter.page.getByText("Table 1 — new order")).toBeVisible();
      await expect(waiter.page.getByText(/2 × Vanilla Milk Tea/).first()).toBeVisible();
      await expect(tableCard(waiter.page, 1).getByText(/Sugar: 50%/)).toBeVisible();
      await waiter.page.getByRole("button", { name: "Start preparing" }).first().click();
      await expect(cust.page.getByRole("heading", { name: /being prepared/ })).toBeVisible({ timeout: 15_000 });
      await tableCard(waiter.page, 1).getByRole("button", { name: "Mark ready" }).click();
      await expect(cust.page.getByRole("heading", { name: /order is ready/ })).toBeVisible({ timeout: 15_000 });
    });

    await test.step("waiter gets the pickup alert and serves", async () => {
      await expect(waiter.page.getByText("Table 1 — order ready for pickup")).toBeVisible({ timeout: 15_000 });
      await waiter.page.getByRole("button", { name: "Mark served" }).first().click();
      await expect(cust.page.getByRole("heading", { name: /Enjoy your drinks/ })).toBeVisible({ timeout: 15_000 });
    });

    await test.step("after Served the waiter taps Print receipt: it marks the order paid, releases the table and opens the print dialog", async () => {
      const card = tableCard(waiter.page, 1);
      await expect(card.getByRole("button", { name: "Request payment" }), "the old Request payment step is gone").toHaveCount(0);
      // the guest's phone: no 'Time to pay' screen while the waiter is bringing the bill
      await expect(cust.page.getByRole("heading", { name: "Time to pay" })).toHaveCount(0);
      // a headless browser has no print dialog: stand in for it and count how often the page asks to print
      // (installed on the live page: this is an in-app navigation, which keeps the page's window)
      await waiter.page.evaluate(() => {
        const w = window as unknown as { __prints?: number };
        w.__prints = 0;
        window.print = () => {
          w.__prints = (w.__prints ?? 0) + 1;
          window.dispatchEvent(new Event("afterprint"));
        };
      });
      await card.getByRole("button", { name: "Print receipt" }).click();
      await waiter.page.getByRole("button", { name: /Tap again: guest paid/ }).first().click(); // two taps: it cannot be undone

      // the receipt opens, already marked paid, and the print dialog starts by itself
      await expect(waiter.page).toHaveURL(/\/staff\/receipt\//);
      await expect(waiter.page.getByText("PAID — M-Pesa")).toBeVisible();
      await expect.poll(() => waiter.page.evaluate(() => (window as unknown as { __prints?: number }).__prints ?? 0), { message: "the print dialog did not open by itself" }).toBe(1);
      await expect(waiter.page.getByText("Receipt printed?"), "the table is already released: nothing left to ask").toHaveCount(0);
      // the receipt: right items, options, total, table, logo
      await expect(waiter.page.getByText("2 × Vanilla Milk Tea")).toBeVisible();
      await expect(waiter.page.getByText(/Sugar: 50% · Ice: Less ice/)).toBeVisible();
      await expect(waiter.page.locator("main").getByText("KES 900").first()).toBeVisible();
      const logo = waiter.page.locator("main").getByRole("img", { name: "Riverside Coffee" });
      await expect(logo, "receipt has no logo").toBeVisible();
      expect(await logo.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
      await expect(waiter.page.getByText("Table 1", { exact: true })).toBeVisible();
      await expect(waiter.page.getByText("Paybill: 630640"), "receipt has no Paybill").toBeVisible();
      await expect(waiter.page.getByText("Account: 112300"), "receipt has no account number").toBeVisible();

      // the guest's phone moves on to the review, and the table is free for the next guests
      await expect(cust.page.getByRole("heading", { name: "How was everything?" })).toBeVisible({ timeout: 15_000 });
      await waiter.page.getByRole("link", { name: "Back" }).click();
      await expect(tableCard(waiter.page, 1).getByText("Available")).toBeVisible({ timeout: 15_000 });
      await expect(tableCard(waiter.page, 1).getByRole("button", { name: "Claim table" })).toBeVisible();
    });

    await test.step("customer rates; admin sees the sale", async () => {
      await cust.page.getByRole("radio", { name: "5 stars" }).click();
      await cust.page.getByPlaceholder(/Tell us what you loved/).fill("Lovely!");
      await cust.page.getByRole("button", { name: "Submit review" }).click();
      await expect(cust.page.getByText("Thank you")).toBeVisible({ timeout: 15_000 });
      await admin.page.goto("/staff/admin");
      await expect(admin.page.getByText("KES 900").first()).toBeVisible();
      await cust.ctx.close();
    });
  }

  expect(await db.order.count({ where: { status: "PAID" } })).toBe(2);
  expect(await db.review.count()).toBe(2);
  await Promise.all([waiter.ctx.close(), admin.ctx.close()]);
});
