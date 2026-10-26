import { test, expect } from "@playwright/test";
import { db, freshWorld, newCustomer, newStaff, PINS, tableUrl, dismissRecommendations } from "./helpers";

// Walk-ins, inventory and recommendations, driven in a real browser. The lower-level rules (stock maths, permissions,
// races) are covered by tests/integration; these check that the screens render and the flows can be completed.

test("recommendations: a pop-up with the priciest dishes after the intro, once per visit, and a pick can be ordered", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await page.goto(tableUrl(w, 0));
  await page.getByRole("button", { name: "Start self order" }).click();
  const sheet = page.getByTestId("recommendations");
  await expect(sheet).toBeVisible({ timeout: 8_000 });
  // the three dearest orderable items: Classic Matcha 500, Vanilla Milk Tea 450, Espresso 250 ("Sold Out Shake" is unavailable)
  await expect(sheet.getByRole("button")).toHaveCount(3);
  const names = await sheet.getByRole("button").allInnerTexts();
  expect(names[0]).toContain("Classic Matcha");
  expect(names[1]).toContain("Vanilla Milk Tea");
  expect(names[2]).toContain("Espresso");
  expect(names.join(" ")).not.toContain("Sold Out Shake");

  // tapping a pick opens that dish to order
  await sheet.getByRole("button", { name: /Espresso/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: /Add to order/ })).toBeVisible();
  await page.getByRole("button", { name: /Add to order/ }).click();
  await expect(page.getByTestId("cart-count")).toHaveText("1");

  // once per visit: not again after a reload
  await page.reload();
  await page.waitForTimeout(2_500);
  await expect(page.getByTestId("recommendations")).toHaveCount(0);
  await ctx.close();
});

test("recommendations: an admin switch removes a category from the pop-up", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/menu");
  await admin.page.getByRole("button", { name: /^Recommended/ }).first().click(); // switches Drinks off
  await expect(admin.page.getByRole("button", { name: /^Not recommended/ }).first()).toBeVisible({ timeout: 15_000 });
  const guest = await newCustomer(browser, baseURL!);
  await guest.page.goto(tableUrl(w, 0));
  await guest.page.getByRole("button", { name: "Start self order" }).click();
  await expect(guest.page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  await guest.page.waitForTimeout(2_500);
  await expect(guest.page.getByTestId("recommendations")).toHaveCount(0); // nothing left to recommend
  await admin.ctx.close();
  await guest.ctx.close();
});

test("inventory: the admin page works with counted items (count, deliver, shopping list, stop)", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/inventory");
  await expect(admin.page.getByRole("heading", { name: "Inventory" })).toBeVisible();

  const start = admin.page.locator("form", { has: admin.page.locator('select[name="itemId"]') });
  await start.locator('select[name="itemId"]').selectOption({ label: "Drinks · Espresso" });
  await start.locator('input[name="qty"]').fill("5");
  await start.locator('input[name="lowAt"]').fill("3");
  await start.locator('input[name="targetQty"]').fill("12");
  await start.getByRole("button", { name: "Start counting" }).click();
  // the page re-renders with a counted item: this is the render that once crashed (a function passed to a client component)
  await expect(admin.page.getByRole("heading", { name: "Counted items" })).toBeVisible();
  await expect(admin.page.getByText("Now counting Espresso.")).toBeVisible();
  await expect(admin.page.getByRole("button", { name: "Stop counting" })).toBeVisible();

  // a delivery with a supplier and cost
  const receive = admin.page.locator("form", { has: admin.page.locator('input[name="supplier"]') });
  await receive.locator('select[name="levelId"]').selectOption({ label: "Espresso" });
  await receive.locator('input[name="qty"]').fill("3");
  await receive.locator('input[name="unitCost"]').fill("100");
  await receive.locator('input[name="supplier"]').fill("Mama Bakes");
  await receive.getByRole("button", { name: "Add delivery" }).click();
  await expect(admin.page.getByText(/3 × Espresso received/)).toBeVisible();
  const level = await db.stockLevel.findFirstOrThrow();
  expect(level).toMatchObject({ qty: 8, unitCost: 100, targetQty: 12, lowAt: 3 });

  // running low puts it on the shopping list, grouped under its supplier
  await db.stockLevel.update({ where: { id: level.id }, data: { qty: 2 } });
  await admin.page.reload();
  const list = admin.page.getByRole("region", { name: "Shopping list" });
  await expect(list.getByRole("heading", { name: "To order" })).toBeVisible();
  await expect(list.getByText("Mama Bakes")).toBeVisible();
  await expect(list.getByText(/Order\s*10\s*×\s*Espresso/)).toBeVisible();

  // stop counting (two taps)
  await admin.page.getByRole("button", { name: "Stop counting" }).click();
  await admin.page.getByRole("button", { name: "Tap again to stop counting" }).click();
  await expect(admin.page.getByText(/Nothing is counted yet/)).toBeVisible({ timeout: 15_000 });
  expect((await db.menuItem.findUniqueOrThrow({ where: { id: w.menu.espresso.id } })).trackStock).toBe(false);
  await admin.ctx.close();
});

test("inventory: a guest cannot order more than is left; the menu says 'Only N left'; the waiter sees it on the board", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  await db.menuItem.update({ where: { id: w.menu.espresso.id }, data: { trackStock: true } });
  await db.stockLevel.create({ data: { menuItemId: w.menu.espresso.id, variant: "", qty: 2, lowAt: 3 } });
  const guest = await newCustomer(browser, baseURL!);
  await guest.page.goto(tableUrl(w, 0));
  await guest.page.getByRole("button", { name: "Start self order" }).click();
  await dismissRecommendations(guest.page);
  await expect(guest.page.getByText("Only 2 left")).toBeVisible({ timeout: 15_000 });

  await guest.page.getByRole("button", { name: /Espresso/ }).first().click();
  await guest.page.getByRole("button", { name: "Increase quantity" }).click();
  await guest.page.getByRole("button", { name: "Increase quantity" }).click(); // 3 > 2 left
  await guest.page.getByRole("button", { name: /Add to order/ }).click();
  await guest.page.getByRole("button", { name: /Place your order/ }).click();
  await guest.page.getByRole("button", { name: /Place order ·/ }).click();
  await expect(guest.page.getByText(/Only 2 Espresso left/)).toBeVisible({ timeout: 15_000 });
  expect(await db.order.count()).toBe(0);

  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await expect(waiter.page.getByText(/Low:/)).toBeVisible({ timeout: 40_000 });
  await expect(waiter.page.getByText(/Espresso \(2\)/)).toBeVisible();
  await guest.ctx.close();
  await waiter.ctx.close();
});

test("walk-in: no table to choose; paid walk-in goes straight to a receipt and is finished", async ({ browser, baseURL }) => {
  await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await waiter.page.getByRole("button", { name: "Walk-in" }).click();
  const dlg = waiter.page.getByRole("dialog", { name: "Walk-in order" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel("Table")).toHaveCount(0);
  await dlg.getByLabel("Name or number (optional)").fill("Hodan");
  await dlg.getByLabel("Customer has paid").check();
  await dlg.getByRole("button", { name: "Add Espresso" }).click();
  await dlg.getByRole("button", { name: /Review order/ }).click();
  await waiter.page.getByRole("button", { name: /Place order & print receipt/ }).click();
  await expect(waiter.page).toHaveURL(/\/staff\/receipt\//, { timeout: 15_000 });
  const receipt = waiter.page.locator("main");
  await expect(receipt).toContainText("Walk-in");
  await expect(receipt).toContainText("Hodan");
  await expect(receipt).toContainText("1 × Espresso");
  await expect(receipt).toContainText("PAID");
  const order = await db.order.findFirstOrThrow({ include: { table: true } });
  expect(order).toMatchObject({ status: "PAID", customerName: "Hodan" });
  expect(order.closedAt).not.toBeNull();
  expect(order.table).toMatchObject({ number: 0, isCounter: true });

  // back on the board: nothing is left open, and no table was used
  await waiter.page.getByRole("link", { name: "Back" }).click();
  await expect(waiter.page.getByRole("heading", { name: /Walk-ins/ })).toHaveCount(0);
  await expect(waiter.page.getByRole("button", { name: "Claim table" })).toHaveCount(20);
  await waiter.ctx.close();
});

test("walk-in: unpaid prints a receipt that says so, then waits for 'Payment received'", async ({ browser, baseURL }) => {
  await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await waiter.page.getByRole("button", { name: "Walk-in" }).click();
  const dlg = waiter.page.getByRole("dialog", { name: "Walk-in order" });
  await dlg.getByRole("button", { name: "Add Espresso" }).click();
  await dlg.getByRole("button", { name: /Review order/ }).click();
  await waiter.page.getByRole("button", { name: /Place order & print receipt/ }).click();
  await expect(waiter.page).toHaveURL(/\/staff\/receipt\//, { timeout: 15_000 });
  await expect(waiter.page.locator("main")).toContainText("NOT YET PAID");

  await waiter.page.getByRole("link", { name: "Back" }).click();
  const ticket = waiter.page.getByTestId("takeaway-ticket");
  await expect(ticket).toContainText("Receipt printed");
  await expect(ticket).toContainText("Not paid");
  // there are no preparing steps for a walk-in
  await expect(ticket.getByRole("button", { name: /Start preparing|Mark ready|Hand over/ })).toHaveCount(0);
  await ticket.getByRole("button", { name: "Payment received" }).click();
  await ticket.getByRole("button", { name: "Tap again: payment received" }).click();
  await expect(waiter.page.getByTestId("takeaway-ticket")).toHaveCount(0, { timeout: 15_000 });
  const order = await db.order.findFirstOrThrow();
  expect(order.status).toBe("PAID");
  expect(order.paidAt).not.toBeNull();
  expect(order.closedAt).not.toBeNull();
  await waiter.ctx.close();
});

test("walk-in: sold-out stock is refused with a clear message, and 'Sell anyway' goes through", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  await db.menuItem.update({ where: { id: w.menu.espresso.id }, data: { trackStock: true } });
  await db.stockLevel.create({ data: { menuItemId: w.menu.espresso.id, variant: "", qty: 1 } });
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await waiter.page.getByRole("button", { name: "Walk-in" }).click();
  const dlg = waiter.page.getByRole("dialog", { name: "Walk-in order" });
  await dlg.getByRole("button", { name: "Add Espresso" }).click();
  await dlg.getByRole("button", { name: "Add one Espresso" }).click(); // 2, only 1 left
  await dlg.getByRole("button", { name: /Review order/ }).click();
  await waiter.page.getByRole("button", { name: /Place order & print receipt/ }).click();
  await expect(waiter.page.getByText("Only 1 Espresso left.")).toBeVisible({ timeout: 10_000 });
  expect(await db.order.count()).toBe(0);
  await waiter.page.getByRole("button", { name: /Sell anyway/ }).click();
  await expect(waiter.page).toHaveURL(/\/staff\/receipt\//, { timeout: 15_000 });
  expect((await db.stockLevel.findFirstOrThrow()).qty).toBe(-1);
  await waiter.ctx.close();
});

test("a guest cannot reach the walk-in counter, and staff APIs refuse signed-out requests", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await waiter.page.getByRole("button", { name: "Walk-in" }).click();
  await waiter.page.getByRole("dialog", { name: "Walk-in order" }).getByRole("button", { name: "Add Espresso" }).click();
  await waiter.page.getByRole("button", { name: /Review order/ }).click();
  await waiter.page.getByRole("button", { name: /Place order & print receipt/ }).click();
  await expect(waiter.page).toHaveURL(/\/staff\/receipt\//, { timeout: 15_000 });
  const counter = await db.table.findFirstOrThrow({ where: { isCounter: true } });
  const anon = await browser.newContext({ baseURL: baseURL! });
  const res = await anon.request.get(`/order/${counter.qrToken}`);
  expect(res.status()).toBe(404);
  for (const p of ["/api/staff/waiter", "/api/staff/menu", "/api/staff/stock"]) expect((await anon.request.get(p)).status(), p).toBe(401);
  void w;
  await anon.close();
  await waiter.ctx.close();
});
