import { test, expect } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db } from "./helpers";

test("the guest types their M-Pesa name under the Paybill and the waiter sees it on the table", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const a = await newCustomer(browser, baseURL!);
  await customerStartAndWait(a.page, w, 0);
  await orderMilkTea(a.page, 1);

  const card = a.page.getByRole("region", { name: "How to pay" });
  await expect(card.getByText("Account number")).toBeVisible({ timeout: 15_000 });
  const name = card.getByLabel("Your M-Pesa name");
  // the name field sits below the Paybill and account number
  const accountY = (await card.getByText("112300").boundingBox())!.y;
  expect((await name.boundingBox())!.y).toBeGreaterThan(accountY);
  const send = card.getByRole("button", { name: "Send" });
  await expect(send, "nothing typed yet").toBeDisabled();
  await name.fill("Amina Yusuf");
  await send.click();
  await expect(card.getByText(/Sent to your waiter/)).toContainText("Amina Yusuf");

  await expect(tableCard(waiter.page, 1).getByText("Amina Yusuf")).toBeVisible({ timeout: 15_000 });
  expect((await db.order.findFirstOrThrow()).mpesaName).toBe("Amina Yusuf");
  // it is still there after a reload
  await a.page.reload();
  await expect(a.page.getByRole("region", { name: "How to pay" }).getByText(/Sent to your waiter/)).toContainText("Amina Yusuf");
  await a.ctx.close();
  await waiter.ctx.close();
});
