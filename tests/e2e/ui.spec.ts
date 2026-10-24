import { test, expect, type Page } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, customerStartAndWait, tableUrl, PINS, db, tableCard, type World, enterMenu } from "./helpers";
import { claimTableDb } from "./dbHelpers";
import { hashPin } from "../../src/lib/pin";

/**
 * Every tappable thing must be at least 44px tall (and wide, for icon buttons). `.btn-sm` is drawn 36px tall but its
 * invisible ::after extends the hit area by 5px top and bottom, so that extra area counts.
 */
async function tapTargetOffenders(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    const sel = "button, a[href], [role=radio], input:not([type=hidden]):not([type=checkbox]), select, textarea, summary";
    document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === "hidden" || el.closest("[aria-hidden=true], .sr-only")) return;
      const after = getComputedStyle(el, "::after");
      const extra = after.content !== "none" && after.position === "absolute" ? 10 : 0;
      const h = r.height + extra;
      if (h < 43.5 || r.width < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 40)}" ${Math.round(r.width)}x${Math.round(h)}`);
    });
    return out;
  });
}

let w: World;
test.beforeEach(async () => {
  w = await freshWorld();
});

test("UI: every customer screen has tap targets of at least 44px", async ({ browser, baseURL }) => {
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await page.goto(tableUrl(w, 0));
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  expect(await tapTargetOffenders(page), "menu").toEqual([]);

  await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await tapTargetOffenders(page), "item sheet").toEqual([]);

  await page.getByRole("button", { name: /Add to order/ }).click();
  expect(await tapTargetOffenders(page), "menu with cart bar").toEqual([]);
  await page.getByRole("button", { name: /Place your order/ }).click();
  expect(await tapTargetOffenders(page), "cart").toEqual([]);

  await page.getByRole("button", { name: /Place order ·/ }).click();
  await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible();
  expect(await tapTargetOffenders(page), "status").toEqual([]);
  await ctx.close();
});

test("UI: the bottom sheet closes with Escape and the back button, and keeps the menu behind it", async ({ browser, baseURL }) => {
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await customerStartAndWait(page, w, 0);
  await claimTableDb(w, 0);
  const row = page.getByRole("button", { name: /Vanilla Milk Tea/ }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await row.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await row.click();
  await page.getByRole("button", { name: "Back to menu" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row).toBeVisible();
  await ctx.close();
});

test("UI: the Paybill and Account numbers are shown and can be copied on the payment screen", async ({ browser, baseURL }) => {
  const url = baseURL!;
  const { ctx, page } = await newCustomer(browser, url);
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
  await customerStartAndWait(page, w, 0);
  await claimTableDb(w, 0);
  await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click({ timeout: 15_000 });
  await page.getByRole("button", { name: /Add to order/ }).click();
  await page.getByRole("button", { name: /Place your order/ }).click();
  await page.getByRole("button", { name: /Place order ·/ }).click();
  const order = await expect.poll(async () => db.order.findFirst(), { timeout: 15_000 }).not.toBeNull().then(() => db.order.findFirstOrThrow());
  await db.order.update({ where: { id: order.id }, data: { status: "AWAITING_PAYMENT" } });
  await expect(page.getByRole("heading", { name: "Time to pay" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("630640").first()).toBeVisible(); // the Paybill
  await expect(page.getByText("112300").first()).toBeVisible(); // the account number
  await expect(page.getByText(/Business number/)).toBeVisible();
  await page.getByRole("button", { name: "Copy paybill number" }).click();
  await expect(page.getByRole("button", { name: /Paybill number copied/ })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("630640");
  await page.getByRole("button", { name: "Copy account number" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("112300");
  expect(await tapTargetOffenders(page), "payment").toEqual([]);
  await ctx.close();
});

test("UI: staff screens have 44px tap targets; waiter 'More' menu holds the secondary actions", async ({ browser, baseURL }) => {
  const url = baseURL!;
  await claimTableDb(w, 0);
  await db.order.create({ data: { tableId: w.tables[0].id, seatingId: "more-menu", total: 450, items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } } });
  const waiter = await newStaff(browser, url, PINS.WAITER, /\/staff\/waiter/);
  await expect(tableCard(waiter.page, 1)).toBeVisible();
  expect(await tapTargetOffenders(waiter.page), "waiter board").toEqual([]);
  const card = tableCard(waiter.page, 1);
  await expect(card.getByRole("button", { name: "Cancel order" })).toHaveCount(0); // hidden until "More" is opened
  await card.getByRole("button", { name: "More" }).click();
  await expect(card.getByRole("button", { name: "Cancel order" })).toBeVisible();
  expect(await tapTargetOffenders(waiter.page), "waiter board with More open").toEqual([]);

  const admin = await newStaff(browser, url, PINS.ADMIN, /\/staff\/admin/);
  for (const path of ["/staff/admin", "/staff/admin/analytics", "/staff/admin/menu", "/staff/admin/tables", "/staff/admin/voids", "/staff/admin/reviews", "/staff/admin/staff", "/staff/admin/settings"]) {
    await admin.page.goto(path);
    await expect(admin.page.locator("h1").first()).toBeVisible();
    expect(await tapTargetOffenders(admin.page), path).toEqual([]);
  }
  for (const c of [waiter, admin]) await c.ctx.close();
});

test("UI: menu photos load in the category strip and in the item sheet", async ({ browser, baseURL }) => {
  await db.menuItem.update({ where: { id: w.menu.milkTea.id }, data: { imageUrl: "/menu/black-tea.jpg" } });
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await customerStartAndWait(page, w, 0);
  await claimTableDb(w, 0);
  const row = page.getByRole("button", { name: /Vanilla Milk Tea/ }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const loaded = (img: import("@playwright/test").Locator) => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0);
  // the menu is a grid of cards, each with its photo on top
  await expect(row.locator("img")).toHaveCount(1);
  const stripImg = row.locator("img");
  await row.scrollIntoViewIfNeeded(); // photos load lazily, as the card scrolls into view
  await expect(stripImg).toBeVisible();
  await expect.poll(() => loaded(stripImg)).toBe(true);

  await row.click();
  const heroImg = page.getByRole("dialog").locator("img").first();
  await expect(heroImg).toBeVisible();
  await expect.poll(() => loaded(heroImg)).toBe(true);
  await expect(page.getByRole("dialog").getByText("How would you like it?")).toBeVisible();
  await ctx.close();
});

test("UI: the wallpaper banner is shown above the menu when set, and the table stand shows a Wi-Fi QR next to the menu QR", async ({ browser, baseURL }) => {
  await db.restaurant.updateMany({ data: { wallpaperUrl: "/riversidecoffee-logo.svg", wifiName: "Riverside Coffee Guest", wifiPassword: "guest-wifi-1" } });
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await page.goto(tableUrl(w, 0));
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible();
  await expect(page.getByTestId("menu-wallpaper")).toHaveCount(1);
  await ctx.close();

  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/tables");
  const card = admin.page.locator("article").filter({ hasText: "Table 1" }).first();
  await expect(card.getByAltText(/join the Riverside Coffee Guest Wi-Fi/)).toBeVisible();
  await expect(card.getByAltText("QR code for table 1")).toBeVisible();
  await expect(card.getByText(/Connect to Wi.Fi/)).toBeVisible();
  await admin.ctx.close();
});

test("UI: the kitchen screen is gone, and the old Kitchen PIN gets a clear message instead of a dead end", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const res = await page.goto("/staff/kitchen");
  expect(res?.status()).toBe(404);
  await page.goto("/staff/login");
  for (const d of PINS.KITCHEN) await page.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/kitchen screen has been removed/i)).toBeVisible();
  await expect(page).toHaveURL(/\/staff\/login/);
  // the waiter's header has no Kitchen tab
  await page.goto("/staff/login");
  for (const d of PINS.WAITER) await page.getByRole("button", { name: d, exact: true }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/staff\/waiter/);
  await expect(page.getByRole("link", { name: "Kitchen" })).toHaveCount(0);
  await ctx.close();
});

test("UI: after printing the receipt the waiter is asked to clear the table (never automatic), and can print again", async ({ browser, baseURL }) => {
  await claimTableDb(w, 0);
  const order = await db.order.create({
    data: { tableId: w.tables[0].id, seatingId: "rcpt", total: 450, status: "PAID", paidAt: new Date(), items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } },
  });
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const page = waiter.page;
  await page.goto(`/staff/receipt/${order.id}`);
  // the headless browser has no print dialog: stand in for it, then fire the same event the browser fires when it closes
  await page.evaluate(() => {
    (window as unknown as { __prints: number }).__prints = 0;
    window.print = () => {
      (window as unknown as { __prints: number }).__prints++;
      window.dispatchEvent(new Event("afterprint"));
    };
  });
  await expect(page.getByText("Receipt printed?")).toHaveCount(0); // nothing is asked before printing

  await page.getByRole("button", { name: "Print receipt" }).click();
  await expect(page.getByText("Receipt printed?")).toBeVisible();
  expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status, "table cleared without being asked").toBe("CLAIMED");

  await page.getByRole("button", { name: "Not yet" }).click();
  await expect(page.getByText("Receipt printed?")).toHaveCount(0);
  await page.getByRole("button", { name: "Print again" }).click();
  expect(await page.evaluate(() => (window as unknown as { __prints: number }).__prints)).toBe(2);

  await page.getByRole("button", { name: /Clear table 1/ }).click();
  await expect(page).toHaveURL(/\/staff\/waiter/);
  await expect.poll(async () => (await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status).toBe("AVAILABLE");
  expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).closedAt).not.toBeNull();
  expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, "a cleared order must stay PAID (sales)").toBe("PAID");

  // reopening an already-cleared receipt still prints, but never offers to clear again
  await page.goto(`/staff/receipt/${order.id}`);
  await page.evaluate(() => { window.print = () => window.dispatchEvent(new Event("afterprint")); });
  await page.getByRole("button", { name: "Print receipt" }).click();
  await expect(page.getByText("Receipt printed?")).toHaveCount(0);
  await waiter.ctx.close();
});

test("UI: an unpaid order's receipt never offers to clear the table", async ({ browser, baseURL }) => {
  await claimTableDb(w, 0);
  const order = await db.order.create({
    data: { tableId: w.tables[0].id, seatingId: "rcpt2", total: 450, status: "SERVED", items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } },
  });
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  await waiter.page.goto(`/staff/receipt/${order.id}`);
  await waiter.page.evaluate(() => { window.print = () => window.dispatchEvent(new Event("afterprint")); });
  await waiter.page.getByRole("button", { name: "Print receipt" }).click();
  await expect(waiter.page.getByText("Receipt printed?")).toHaveCount(0);
  await expect(waiter.page.getByText("NOT YET PAID")).toBeVisible();
  await waiter.ctx.close();
});

test("UI: 'Start a new order' after paying goes straight to the menu, and ordering again works", async ({ browser, baseURL }) => {
  await claimTableDb(w, 0);
  await db.table.update({ where: { id: w.tables[0].id }, data: { seatingId: "seat-new" } });
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await page.goto(tableUrl(w, 0));
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await db.seatDevice.findFirst({ where: { seatingId: "seat-new" } }))?.approved, { timeout: 15_000 }).toBe(true);
  const order = await db.order.create({
    data: { tableId: w.tables[0].id, seatingId: "seat-new", total: 450, status: "PAID", paidAt: new Date(), items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } },
  });
  await expect(page.getByRole("heading", { name: /How was everything/ })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("heading", { name: "Thank you" })).toBeVisible();

  // the button leads straight back to the menu, even before the waiter has cleared the table
  await page.getByRole("button", { name: "Start a new order" }).click();
  await enterMenu(page); // a new start plays the intro film again, then the menu
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 10_000 });
  await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
  await page.getByRole("button", { name: /Add to order/ }).click();
  await page.getByRole("button", { name: /Place your order/ }).click();
  await page.getByRole("button", { name: /Place order ·/ }).click();
  await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 20_000 });
  expect(await db.order.count({ where: { status: "PLACED" } })).toBe(1);
  expect(order.id).toBeTruthy();
  await ctx.close();
});

test("UI: the PIN pad shows six dots, and 4-digit and 6-digit PINs both sign in", async ({ browser, baseURL }) => {
  await db.staff.update({ where: { id: w.staff.waiter2.id }, data: { pin: hashPin("482913") } }); // a 6-digit PIN
  const ctx = await browser.newContext({ baseURL: baseURL!, viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const dots = () => page.locator('[aria-label$="digits entered"] span').count();
  const enter = async (pin: string) => {
    await page.goto("/staff/login");
    await expect(page.getByText(/Enter all the digits of your PIN/)).toBeVisible();
    expect(await dots(), "dots before typing").toBe(6);
    for (const d of pin) await page.getByRole("button", { name: d, exact: true }).click();
    await page.getByRole("button", { name: "Sign in" }).click();
  };
  await enter("482913");
  await expect(page).toHaveURL(/\/staff\/waiter/);
  await expect(page.getByRole("heading", { name: "Tables" })).toBeVisible(); // let the board finish loading before leaving it
  await page.context().clearCookies();
  await enter(PINS.WAITER); // the 4-digit PIN still works
  await expect(page).toHaveURL(/\/staff\/waiter/);
  await expect(page.getByRole("heading", { name: "Tables" })).toBeVisible();
  await ctx.close();
});

test("UI: the waiter sees what was ordered the moment the order arrives (items, options, notes), without opening anything", async ({ browser, baseURL }) => {
  await claimTableDb(w, 0);
  const order = await db.order.create({
    data: {
      tableId: w.tables[0].id, seatingId: "see-items", total: 1400, status: "PLACED",
      items: { create: [
        { menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 2, selectedOptions: { "Sugar level": "50%", "Ice level": "Less ice" }, notes: "extra pearls please" },
        { menuItemId: w.menu.espresso.id, name: "Espresso", unitPrice: 250, quantity: 1, selectedOptions: {} },
      ] },
    },
  });
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const page = waiter.page;
  const banner = page.locator("div").filter({ hasText: "Table 1 — new order" }).filter({ has: page.getByRole("button", { name: "Start preparing" }) }).last();
  await expect(banner).toBeVisible({ timeout: 15_000 });
  // in the new-order alert itself, with nothing clicked
  await expect(banner.getByText(/2 × Vanilla Milk Tea/)).toBeVisible();
  await expect(banner.getByText(/Sugar: 50%/)).toBeVisible();
  await expect(banner.getByText(/Ice: Less ice/)).toBeVisible();
  await expect(banner.getByText(/extra pearls please/)).toBeVisible();
  await expect(banner.getByText(/1 × Espresso/)).toBeVisible();
  // and on the table card, already open
  const card = tableCard(page, 1);
  await expect(card.getByText(/2 × Vanilla Milk Tea/)).toBeVisible();
  await expect(card.getByText(/extra pearls please/)).toBeVisible();

  // still visible while preparing and when ready (that is when the waiter carries it over)
  for (const status of ["PREPARING", "READY"] as const) {
    await db.order.update({ where: { id: order.id }, data: { status } });
    await expect(card.getByText(/2 × Vanilla Milk Tea/), `items hidden while ${status}`).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText(/Ice: Less ice/)).toBeVisible();
  }
  await waiter.ctx.close();
});

test("UI: a guest whose table was released can scan again and order, with no waiter step", async ({ browser, baseURL }) => {
  await claimTableDb(w, 0);
  await db.table.update({ where: { id: w.tables[0].id }, data: { seatingId: "first-visit" } });
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await page.goto(tableUrl(w, 0));
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await db.seatDevice.findFirst({ where: { seatingId: "first-visit" } }))?.approved, { timeout: 15_000 }).toBe(true);
  // their first order is served, paid and the table released (what the waiter's "Print receipt" does)
  await db.order.create({
    data: { tableId: w.tables[0].id, seatingId: "first-visit", total: 450, status: "PAID", paidAt: new Date(), closedAt: new Date(), items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } },
  });
  await db.table.update({ where: { id: w.tables[0].id }, data: { status: "AVAILABLE", seatingId: null, claimedById: null, claimedAt: null } });
  await expect(page.getByRole("heading", { name: /How was everything/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: "Start a new order" }).click();
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
  await page.getByRole("button", { name: /Add to order/ }).click();
  await page.getByRole("button", { name: /Place your order/ }).click();
  await page.getByRole("button", { name: /Place order ·/ }).click();
  await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 20_000 });
  expect(await db.order.count({ where: { closedAt: null } })).toBe(1);
  expect((await db.table.findUniqueOrThrow({ where: { id: w.tables[0].id } })).status).toBe("CLAIMED"); // the order seated the table
  await ctx.close();
});

test("UI: a finished party's phone stays on its own thank-you screen when the next party orders", async ({ browser, baseURL }) => {
  await claimTableDb(w, 0);
  await db.table.update({ where: { id: w.tables[0].id }, data: { seatingId: "first-visit" } });
  const { ctx, page } = await newCustomer(browser, baseURL!);
  await page.goto(tableUrl(w, 0));
  await enterMenu(page);
  await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await db.seatDevice.findFirst({ where: { seatingId: "first-visit" } }))?.approved, { timeout: 15_000 }).toBe(true);
  await db.order.create({
    data: { tableId: w.tables[0].id, seatingId: "first-visit", total: 450, status: "PAID", paidAt: new Date(), closedAt: new Date(), items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } },
  });
  await db.table.update({ where: { id: w.tables[0].id }, data: { status: "AVAILABLE", seatingId: null, claimedById: null, claimedAt: null } });
  await expect(page.getByRole("heading", { name: /How was everything/ })).toBeVisible({ timeout: 20_000 });
  // the guest walks away (phone stays on the review screen); the next party orders
  await db.table.update({ where: { id: w.tables[0].id }, data: { status: "CLAIMED", seatingId: "party-b", claimedAt: new Date() } });
  await db.order.create({
    data: { tableId: w.tables[0].id, seatingId: "party-b", total: 500, items: { create: [{ menuItemId: w.menu.matcha.id, name: "Classic Matcha", unitPrice: 500, quantity: 1, selectedOptions: {} }] } },
  });
  await page.waitForTimeout(6000); // longer than a poll
  await expect(page.getByRole("heading", { name: /How was everything/ })).toBeVisible();
  await expect(page.getByText("Classic Matcha")).toHaveCount(0);
  await ctx.close();
});

test("UI: admin can set the Paybill and Account in Settings, and the receipt prints them (a till-only restaurant still prints its till)", async ({ browser, baseURL }) => {
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/settings");
  await admin.page.getByLabel("Paybill number").fill("555444");
  await admin.page.getByLabel("Account number").fill("Riverside Coffee-9");
  await admin.page.getByRole("button", { name: "Save settings" }).click();
  await expect(admin.page.getByText("Saved")).toBeVisible();
  const r = await db.restaurant.findFirstOrThrow();
  expect([r.paybillNumber, r.paybillAccount]).toEqual(["555444", "Riverside Coffee-9"]);
  // a malformed Paybill is refused with a clear message
  await admin.page.getByLabel("Paybill number").fill("12");
  await admin.page.getByRole("button", { name: "Save settings" }).click();
  await expect(admin.page.getByText(/Paybill number should be 5–7 digits/)).toBeVisible();

  const order = await db.order.create({ data: { tableId: w.tables[0].id, seatingId: "pb", total: 450, status: "SERVED", items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } } });
  await admin.page.goto(`/staff/receipt/${order.id}`);
  await expect(admin.page.getByText("Paybill: 555444")).toBeVisible();
  await expect(admin.page.getByText("Account: Riverside Coffee-9")).toBeVisible();
  await expect(admin.page.getByText(/^Till:/)).toHaveCount(0);

  await db.restaurant.updateMany({ data: { paybillNumber: null, paybillAccount: null, tillNumber: "246810" } });
  await admin.page.reload();
  await expect(admin.page.getByText("Till: 246810")).toBeVisible();
  await expect(admin.page.getByText(/Paybill:/)).toHaveCount(0);
  await admin.ctx.close();
});
