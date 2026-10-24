import { test, expect } from "@playwright/test";
import { freshWorld, newStaff, newCustomer, PINS, db, tableUrl } from "./helpers";
import { hashPin } from "../../src/lib/pin";

const PAYLOADS = [
  `<img src=x onerror="window.__xss=(window.__xss||0)+1">`,
  `<script>window.__xss=(window.__xss||0)+1</script>`,
  `"><svg onload="window.__xss=(window.__xss||0)+1">`,
];
const P = PAYLOADS[0];

test("E. HTML/script in every user-controlled string never executes and is shown as text", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const url = baseURL!;

  // Poison every free-text field the app displays.
  await db.restaurant.update({ where: { id: w.restaurant.id }, data: { name: `Z ${PAYLOADS[2]}` } });
  const cat = await db.menuCategory.findFirstOrThrow();
  await db.menuCategory.update({ where: { id: cat.id }, data: { name: `Cat ${PAYLOADS[1]}` } });
  const item = await db.menuItem.create({ data: { categoryId: cat.id, name: `Item ${P}`, description: `Desc ${PAYLOADS[1]}`, price: 100 } });
  await db.staff.create({ data: { branchId: w.branch.id, name: `Staff ${P}`, role: "WAITER", pin: hashPin("4444") } });
  await db.table.update({ where: { id: w.tables[0].id }, data: { status: "CLAIMED", seatingId: "xss-seating", claimedById: (await db.staff.findFirstOrThrow({ where: { name: { startsWith: "Staff" } } })).id } });
  const order = await db.order.create({
    data: {
      tableId: w.tables[0].id,
      total: 100,
      status: "PAID",
      paidAt: new Date(),
      items: { create: [{ menuItemId: item.id, name: `Item ${P}`, unitPrice: 100, quantity: 1, notes: `Note ${PAYLOADS[1]}`, selectedOptions: { [`Opt ${P}`]: `Val ${P}` } }] },
    },
  });
  await db.review.create({ data: { orderId: order.id, stars: 5, note: `Review ${P} ${PAYLOADS[1]}`, notePublished: true } });

  const admin = await newStaff(browser, url, PINS.ADMIN, /\/staff\/admin/);
  const cust = await newCustomer(browser, url);
  const pages = [
    [cust.page, "/"],
    [cust.page, tableUrl(w, 0)],
    [admin.page, "/staff/admin"],
    [admin.page, "/staff/admin/menu"],
    [admin.page, "/staff/admin/reviews"],
    [admin.page, "/staff/admin/staff"],
    [admin.page, "/staff/admin/tables"],
    [admin.page, "/staff/admin/settings"],
    [admin.page, "/staff/waiter"],
    [admin.page, `/staff/receipt/${order.id}`],
  ] as const;

  const dialogs: string[] = [];
  for (const p of [cust.page, admin.page]) p.on("dialog", (d) => (dialogs.push(d.message()), d.dismiss()));

  for (const [page, path] of pages) {
    await page.goto(path, { waitUntil: "networkidle" });
    await page.waitForTimeout(500);
    const fired = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss ?? 0);
    expect(fired, `script executed on ${path}`).toBe(0);
    const injected = await page.evaluate(() => document.querySelectorAll("img[src='x'], svg[onload], [onerror], [onload]").length);
    // Next.js embeds page data as JSON strings inside its own inline scripts, so only a script whose BODY is the payload counts.
    const marker = await page.evaluate(() => Array.from(document.querySelectorAll("script")).some((s) => (s.textContent ?? "").trim().startsWith("window.__xss")));
    expect(marker, `payload became a live <script> on ${path}`).toBe(false);
    expect(injected, `payload became live markup on ${path}`).toBe(0);
  }
  expect(dialogs).toEqual([]);

  // The malicious text is visible as plain text somewhere it should be (proves it wasn't silently dropped or executed)
  await admin.page.goto("/staff/admin/reviews");
  await expect(admin.page.getByText("<img src=x", { exact: false }).first()).toBeVisible();
  await admin.page.goto(`/staff/receipt/${order.id}`);
  await expect(admin.page.getByText("<script>", { exact: false }).first()).toBeVisible();
});
