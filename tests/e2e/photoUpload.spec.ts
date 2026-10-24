import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { freshWorld, newStaff, PINS, db } from "./helpers";

test("admin uploads their own photo for an item; it is saved, and a non-picture is refused kindly", async ({ browser, baseURL }) => {
  await freshWorld();
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/menu");
  await expect(admin.page.getByText("no photo").first()).toBeVisible();

  const row = admin.page.locator("li", { hasText: "Espresso" });
  await row.getByText("Edit ▾").click();
  const photo = row.getByRole("region", { name: "Photo for Espresso" });
  const input = photo.getByLabel("Choose a picture for Espresso");

  // something that is not a picture
  await input.setInputFiles({ name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is not a picture") });
  await expect(photo.getByRole("status")).toContainText(/Couldn't read that picture/);
  expect((await db.menuItem.findFirstOrThrow({ where: { name: "Espresso" } })).imageUrl).toBeNull();

  // a real photo from disk
  const dir = path.join(process.cwd(), "public", "menu");
  const file = fs.readdirSync(dir).find((f) => f.endsWith(".jpg"))!;
  await input.setInputFiles(path.join(dir, file));
  await expect(photo.getByRole("status")).toContainText("Photo saved", { timeout: 20_000 });
  const item = await db.menuItem.findFirstOrThrow({ where: { name: "Espresso" } });
  expect(item.imageUrl).toMatch(/^\/api\/menu-image\//);
  const saved = await db.menuImage.findFirstOrThrow();
  expect(saved.contentType).toBe("image/jpeg");
  expect(saved.data.length).toBeLessThan(2.5 * 1024 * 1024);
  await expect(photo.getByRole("img", { name: "Photo of Espresso" })).toBeVisible();

  // anyone can load the stored picture
  const res = await admin.page.request.get(item.imageUrl!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/jpeg");
  await admin.ctx.close();
});

test("a guest's menu shows an uploaded photo", async ({ browser, baseURL }) => {
  const w = await freshWorld();
  const admin = await newStaff(browser, baseURL!, PINS.ADMIN, /\/staff\/admin/);
  await admin.page.goto("/staff/admin/menu");
  const row = admin.page.locator("li", { hasText: "Espresso" });
  await row.getByText("Edit ▾").click();
  const dir = path.join(process.cwd(), "public", "menu");
  await row.getByLabel("Choose a picture for Espresso").setInputFiles(path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith(".jpg"))!));
  await expect(row.getByRole("status")).toContainText("Photo saved", { timeout: 20_000 });

  // a table the waiter has seated, then the guest's menu
  const { newCustomer, customerStartAndWait, tableCard } = await import("./helpers");
  const waiter = await newStaff(browser, baseURL!, PINS.WAITER, /\/staff\/waiter/);
  const guest = await newCustomer(browser, baseURL!);
  await customerStartAndWait(guest.page, w, 0);
  await tableCard(waiter.page, 1).getByRole("button", { name: "Claim table" }).click();
  const img = guest.page.getByTestId("menu-card").getByRole("img", { name: "Espresso" }); // each item card shows its photo
  await expect(img).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
  for (const c of [admin, guest, waiter]) await c.ctx.close();
});
