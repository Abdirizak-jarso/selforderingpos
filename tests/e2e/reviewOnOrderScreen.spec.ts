import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, customerStartAndWait, orderMilkTea, db } from "./helpers";

test("the order screen ends with a review form, then a thank-you once the guest has rated", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const g = await newCustomer(browser, baseURL!);
  await customerStartAndWait(g.page, w, 0);
  await orderMilkTea(g.page, 1);
  await expect(g.page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 15_000 });
  // the list shows the order's steps; the review sits below it
  await expect(g.page.getByRole("list", { name: "Order progress" }).getByRole("listitem")).toHaveText(["Order received", "Preparing", "Ready", "Served"]);
  const form = g.page.getByRole("region", { name: "Review your visit" });
  await form.scrollIntoViewIfNeeded();
  await expect(form.getByRole("button", { name: "Send review" })).toBeDisabled();
  await form.getByRole("radio", { name: "5 stars" }).click();
  await form.getByPlaceholder(/what you loved/).fill("Lovely ube latte");
  await form.getByRole("button", { name: "Send review" }).click();
  await expect(g.page.getByTestId("thank-you")).toContainText("Maraming salamat", { timeout: 15_000 });
  await expect.poll(async () => (await db.review.findFirst())?.stars).toBe(5);
  await g.ctx.close();
});
