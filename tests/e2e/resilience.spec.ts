import { test, expect, type Page } from "@playwright/test";
import { freshWorld, newCustomer, newStaff, tableCard, customerStartAndWait, orderMilkTea, PINS, db, tableUrl, phone, type World } from "./helpers";
import { claimTableDb } from "./dbHelpers";

let w: World;
test.beforeEach(async () => {
  w = await freshWorld();
});

/** Put a customer on the menu of table 1: scanning the code is all it takes. */
async function customerOnMenu(page: Page, idx = 0) {
  await customerStartAndWait(page, w, idx);
}

test.describe("H. flaky phone connections", () => {
  test("offline while placing an order: clear message, nothing lost or duplicated, works after reconnect", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
    await page.getByRole("button", { name: /Add to order/ }).click();
    await page.getByRole("button", { name: /Place your order/ }).click();

    await ctx.setOffline(true);
    await page.getByRole("button", { name: /Place order ·/ }).click();
    await page.waitForTimeout(2500);
    // The page must still be alive and tell the user something useful — not blank, not an error boundary.
    await expect(page.locator("body")).not.toContainText(/Application error|Unhandled Runtime Error/);
    const bodyText = (await page.locator("body").innerText()).trim();
    expect(bodyText.length, "page went blank while offline").toBeGreaterThan(20);
    expect(await db.order.count()).toBe(0);
    await expect(page.getByText(/connection|offline|try again|couldn.t|network/i).first(), "no user-facing message about the lost connection").toBeVisible();

    await ctx.setOffline(false);
    await page.getByRole("button", { name: /Place order ·/ }).click();
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 20_000 });
    expect(await db.order.count()).toBe(1);
    await ctx.close();
  });

  test("response lost after the server already created the order: phone recovers to the order status by itself, still exactly one order", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
    await page.getByRole("button", { name: /Add to order/ }).click();
    await page.getByRole("button", { name: /Place your order/ }).click();

    let dropped = false;
    await page.route(/\/order\//, async (route) => {
      const req = route.request();
      if (!dropped && req.method() === "POST" && req.headers()["next-action"]) {
        dropped = true;
        await route.fetch(); // the server processes it…
        await route.abort("connectionreset"); // …but the phone never hears back
      } else await route.continue();
    });
    await page.getByRole("button", { name: /Place order ·/ }).click();

    await expect.poll(() => db.order.count(), { timeout: 15_000 }).toBe(1);
    await expect(page.getByRole("heading", { name: /Order received/ }), "phone stuck on cart after a lost response").toBeVisible({ timeout: 20_000 });
    expect(await db.order.count()).toBe(1);
    await ctx.close();
  });

  test("slow 3G: the whole ordering flow still completes", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8 });
    await customerOnMenu(page);
    await orderMilkTea(page, 1);
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 60_000 });
    expect(await db.order.count()).toBe(1);
    await ctx.close();
  });

  test("polling failures show a banner, the page stays up, and it self-heals when the server answers again", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    await page.route(/\/api\/public\/table\//, (r) => r.abort());
    await expect(page.getByText(/Connection problem/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: /Vanilla Milk Tea/ }).first()).toBeVisible(); // still usable
    await page.route(/\/api\/public\/table\//, (r) => r.fulfill({ status: 500, body: "boom" }));
    await page.waitForTimeout(4500);
    await expect(page.locator("body")).not.toContainText(/boom|Internal Server Error/);
    await page.unroute(/\/api\/public\/table\//);
    await expect(page.getByText(/Connection problem/)).toBeHidden({ timeout: 15_000 });
    await ctx.close();
  });

  test("a slow server never gets piled on: each phone has at most one poll in flight", async ({ browser, baseURL }) => {
    test.setTimeout(90_000);
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    let inFlight = 0;
    let maxInFlight = 0;
    let served = 0;
    await page.route(/\/api\/public\/table\//, async (route) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise((r) => setTimeout(r, 9000)); // a very slow server: slower than the polling interval
        const res = await route.fetch();
        await route.fulfill({ response: res });
        served++;
      } catch {
        // the test ended while this request was still waiting: nothing to do
      } finally {
        inFlight--;
      }
    });
    await page.waitForTimeout(32_000);
    expect(served, "the phone stopped polling altogether").toBeGreaterThan(0);
    expect(maxInFlight, "a new poll started while the previous one was still waiting (this is what overloads a slow server)").toBe(1);
    await page.unrouteAll({ behavior: "ignoreErrors" }); // requests still waiting must not leak errors into the next test
    await ctx.close();
  });

  test("a backgrounded tab catches up immediately when it comes back", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerStartAndWait(page, w, 0);
    await orderMilkTea(page, 1);
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 20_000 });
    const setVis = (v: "hidden" | "visible") =>
      page.evaluate((state) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
        document.dispatchEvent(new Event("visibilitychange"));
      }, v);
    await setVis("hidden");
    await page.waitForTimeout(2500); // let a poll that was already on its way finish; none start while hidden
    await db.order.updateMany({ data: { status: "READY" } }); // the order is ready while the phone is in a pocket
    await page.waitForTimeout(6000); // > 1 poll interval: nothing should have refreshed
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible();
    await setVis("visible");
    await expect(page.getByRole("heading", { name: /order is ready/ })).toBeVisible({ timeout: 3000 }); // not a full 4s poll away
    await ctx.close();
  });

  test("dead/regenerated QR while the page is open: the customer is told the code is no longer valid", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    await db.table.update({ where: { id: w.tables[0].id }, data: { qrToken: "regenerated-token-xyz" } });
    await page.waitForTimeout(6000);
    await expect(page.getByText(/no longer valid|scan again|invalid|expired|not found/i).first(), "customer left on a working-looking page whose polling silently 404s").toBeVisible();
    await ctx.close();
  });

  test("unknown QR token shows the 404 page", async ({ page }) => {
    const res = await page.goto("/order/not-a-real-token");
    expect(res?.status()).toBe(404);
    await expect(page.locator("body")).not.toContainText(/Prisma|stack|at .*\.ts/);
  });
});

test.describe("H. small screens, large text, landscape", () => {
  const sizes = [
    { name: "320x568 (tiny Android)", viewport: { width: 320, height: 568 } },
    { name: "landscape 727x393", viewport: { width: 727, height: 393 } },
  ];
  for (const s of sizes) {
    for (const bigText of [false, true]) {
      test(`customer flow fits ${s.name}${bigText ? " with 200% text" : ""}`, async ({ browser, baseURL }) => {
        const ctx = await browser.newContext({ ...phone, viewport: s.viewport, baseURL });
        const page = await ctx.newPage();
        if (bigText) await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = "200%")));
        await customerOnMenu(page);
        const overflow = async (label: string) =>
          // Compare with the phone's real width: a too-wide page makes a mobile browser grow its layout viewport,
          // so comparing with window.innerWidth would hide exactly the overflow we're looking for.
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `page wider than the ${s.viewport.width}px screen on ${label}`).toBeLessThanOrEqual(s.viewport.width + 1);
        await overflow("menu");
        await page.getByRole("button", { name: /Vanilla Milk Tea/ }).first().click();
        await overflow("item sheet");
        const add = page.getByRole("button", { name: /Add to order/ });
        await add.scrollIntoViewIfNeeded();
        await expect(add).toBeVisible();
        await add.click();
        await overflow("menu with cart");
        const place = page.getByRole("button", { name: /Place your order/ });
        await place.scrollIntoViewIfNeeded();
        await place.click();
        await overflow("cart");
        const confirm = page.getByRole("button", { name: /Place order ·/ });
        await confirm.scrollIntoViewIfNeeded();
        await expect(confirm).toBeInViewport();
        await confirm.click();
        await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 20_000 });
        await overflow("status");
        await ctx.close();
      });
    }
  }
});

test.describe("G/H. long-running staff screens", () => {
  test("polling intervals never stack up on two waiter screens and a customer screen", async ({ browser, baseURL }) => {
    const track = () => {
      const live = new Set<number>();
      const set = window.setInterval.bind(window);
      const clear = window.clearInterval.bind(window);
      (window as unknown as { __live: Set<number> }).__live = live;
      window.setInterval = ((fn: TimerHandler, ms?: number, ...a: unknown[]) => {
        const id = set(fn, ms, ...a);
        live.add(id);
        return id;
      }) as typeof window.setInterval;
      window.clearInterval = ((id?: number) => {
        if (id !== undefined) live.delete(id);
        clear(id);
      }) as typeof window.clearInterval;
    };
    const kitchen = await newStaff(browser, baseURL!, PINS.WAITER2, /waiter/); // a second waiter screen (there is no kitchen screen any more)
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /waiter/);
    const cust = await newCustomer(browser, baseURL!);
    for (const p of [kitchen.page, waiter.page, cust.page]) await p.addInitScript(track);
    await kitchen.page.goto("/staff/waiter");
    await waiter.page.goto("/staff/waiter");
    await customerStartAndWait(cust.page, w, 0);

    const live = (p: Page) => p.evaluate(() => (window as unknown as { __live: Set<number> }).__live.size);
    const before = [await live(kitchen.page), await live(waiter.page), await live(cust.page)];

    // Generate lots of state churn (re-renders) for ~25s: claim/order/advance via the DB.
    await claimTableDb(w, 0);
    for (let i = 0; i < 4; i++) {
      await db.order.deleteMany();
      const o = await db.order.create({ data: { tableId: w.tables[0].id, total: 450, items: { create: [{ menuItemId: w.menu.milkTea.id, name: "Vanilla Milk Tea", unitPrice: 450, quantity: 1, selectedOptions: {} }] } } });
      await kitchen.page.waitForTimeout(3500);
      for (const s of ["PREPARING", "READY", "SERVED"] as const) {
        await db.order.update({ where: { id: o.id }, data: { status: s } });
        await waiter.page.waitForTimeout(1200);
      }
    }
    const after = [await live(kitchen.page), await live(waiter.page), await live(cust.page)];
    // Timers must never GROW (a leak). They may shrink: the waiting screen has one extra timer that goes away once the table is seated.
    expect(after.map((n, i) => n - before[i]).every((d) => d <= 0), `live intervals before=${before} after=${after}`).toBe(true);
    await Promise.all([kitchen.ctx.close(), waiter.ctx.close(), cust.ctx.close()]);
  });

  test("waiter board recovers when the server errors mid-service", async ({ browser, baseURL }) => {
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /waiter/);
    await expect(tableCard(waiter.page, 1)).toBeVisible({ timeout: 15_000 });
    await waiter.page.route("**/api/staff/waiter", (r) => r.fulfill({ status: 503, body: "down" }));
    await waiter.page.waitForTimeout(5000);
    await expect(waiter.page.locator("body")).not.toContainText(/Application error/);
    expect((await waiter.page.locator("body").innerText()).length).toBeGreaterThan(30);
    await waiter.page.unroute("**/api/staff/waiter");
    await claimTableDb(w, 0);
    await db.order.create({ data: { tableId: w.tables[0].id, seatingId: "svc", total: 250, items: { create: [{ menuItemId: w.menu.espresso.id, name: "Espresso", unitPrice: 250, quantity: 1, selectedOptions: {} }] } } });
    await expect(waiter.page.getByText("Table 1 — new order")).toBeVisible({ timeout: 15_000 });
    await waiter.ctx.close();
  });

  test("waiter sound: the alert control is prominent until audio is unlocked (no silently missed new orders)", async ({ browser, baseURL }) => {
    const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /waiter/);
    await waiter.page.goto("/staff/waiter");
    await expect(waiter.page.getByRole("button", { name: "Tap to enable sound" })).toBeVisible();
    await waiter.page.getByRole("button", { name: "Tap to enable sound" }).click();
    await expect(waiter.page.getByRole("button", { name: "Sound on" })).toBeVisible();
    // after a reload, sound is remembered but still needs a tap: the UI must not claim "Sound on" while audio is locked
    await waiter.page.reload();
    const claimsOn = await waiter.page.getByRole("button", { name: "Sound on" }).isVisible();
    expect(claimsOn, "UI says 'Sound on' after reload though the browser has re-locked audio").toBe(false);
    await waiter.ctx.close();
  });
});

test.describe("I. admin changes during service", () => {
  test("item disabled while in a customer's cart: order attempt gives a readable message and the phone recovers", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    await page.getByRole("button", { name: /Espresso/ }).first().click();
    await page.getByRole("button", { name: /Add to order/ }).click();
    await page.getByRole("button", { name: /Place your order/ }).click();
    await db.menuItem.update({ where: { id: w.menu.espresso.id }, data: { available: false } });
    await page.getByRole("button", { name: /Place order ·/ }).click();
    await expect(page.getByText(/no longer available/i)).toBeVisible({ timeout: 15_000 });
    expect(await db.order.count()).toBe(0);
    await ctx.close();
  });

  test("Paybill changed by admin mid-payment: the new one shows up on a phone that is already open", async ({ browser, baseURL }) => {
    const { ctx, page } = await newCustomer(browser, baseURL!);
    await customerOnMenu(page);
    await orderMilkTea(page, 1);
    await expect(page.getByRole("heading", { name: /Order received/ })).toBeVisible({ timeout: 15_000 });
    const order = await db.order.findFirstOrThrow();
    await db.order.update({ where: { id: order.id }, data: { status: "AWAITING_PAYMENT" } });
    await db.restaurant.update({ where: { id: w.restaurant.id }, data: { paybillNumber: "777888", paybillAccount: "4242" } });
    // payment details come with every poll while paying; showing a stale Paybill would send the guest's money to the wrong place
    await expect(page.getByText("777888").first(), "customer is shown the OLD Paybill after admin changed it").toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("4242").first()).toBeVisible();
    await ctx.close();
  });
});
