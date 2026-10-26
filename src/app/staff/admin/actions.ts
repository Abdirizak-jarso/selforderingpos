"use server";

import { randomBytes } from "crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { Prisma, StaffRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError, requireStaff } from "@/lib/auth";
import { hashPin, isValidPin } from "@/lib/pin";
import { SUGAR_ICE_OPTIONS } from "@/lib/menu";
import { MENU_TAG } from "@/lib/public";
import { changeStock, returnStock, StockError } from "@/lib/stock";
import { VOID_REASONS } from "@/lib/orders";

export type FormState = { ok: boolean; message: string } | null;

class FormError extends Error {}

async function admin() {
  const staff = await requireStaff("ADMIN");
  const branch = await prisma.branch.findUniqueOrThrow({ where: { id: staff.branchId } });
  return { staff, branchId: branch.id, restaurantId: branch.restaurantId };
}

/** Run an admin mutation from a form; turns validation/auth errors into a form message. */
async function handle(path: string, fn: () => Promise<string | void>): Promise<FormState> {
  try {
    const message = await fn();
    revalidatePath(path);
    revalidateTag(MENU_TAG);
    return { ok: true, message: message || "Saved" };
  } catch (e) {
    if (e instanceof FormError || e instanceof AuthError) return { ok: false, message: e.message };
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false, message: "That already exists." };
    }
    throw e;
  }
}

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

function requiredStr(fd: FormData, key: string, label: string, max = 120): string {
  const v = str(fd, key);
  if (!v) throw new FormError(`${label} is required.`);
  if (v.length > max) throw new FormError(`${label} is too long.`);
  return v;
}

function price(fd: FormData): number {
  const raw = str(fd, "price");
  if (!/^\d+$/.test(raw)) throw new FormError("Price must be a whole number of shillings.");
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new FormError("Price must be a whole number of shillings.");
  return n;
}

function optionalUrl(fd: FormData, key: string): string | null {
  const v = str(fd, key);
  if (!v) return null;
  if (!/^(https?:\/\/|\/)/.test(v)) throw new FormError("Image/logo URL must start with http(s):// or /");
  return v.slice(0, 500);
}

// ---------- Menu ----------

async function ownCategory(id: string, restaurantId: string) {
  const c = await prisma.menuCategory.findFirst({ where: { id, restaurantId } });
  if (!c) throw new FormError("Category not found.");
  return c;
}

async function ownItem(id: string, restaurantId: string) {
  const i = await prisma.menuItem.findFirst({ where: { id, category: { restaurantId } } });
  if (!i) throw new FormError("Item not found.");
  return i;
}

export async function createCategory(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/menu", async () => {
    const { restaurantId } = await admin();
    const name = requiredStr(fd, "name", "Category name");
    const last = await prisma.menuCategory.findFirst({ where: { restaurantId }, orderBy: { sortOrder: "desc" } });
    await prisma.menuCategory.create({ data: { restaurantId, name, sortOrder: (last?.sortOrder ?? -1) + 1 } });
    return `Added “${name}”`;
  });
}

export async function renameCategory(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/menu", async () => {
    const { restaurantId } = await admin();
    const c = await ownCategory(str(fd, "id"), restaurantId);
    await prisma.menuCategory.update({ where: { id: c.id }, data: { name: requiredStr(fd, "name", "Category name") } });
  });
}

/** Switch a category in or out of the guest's "Recommended for you" pop-up (food in, drinks and add-ons out). */
export async function setCategoryRecommend(id: string, on: boolean): Promise<FormState> {
  return handle("/staff/admin/menu", async () => {
    const { restaurantId } = await admin();
    const c = await ownCategory(id, restaurantId);
    await prisma.menuCategory.update({ where: { id: c.id }, data: { recommend: on } });
    return on ? `${c.name} can be recommended.` : `${c.name} won't be recommended.`;
  });
}

export async function moveCategory(id: string, dir: -1 | 1) {
  const { restaurantId } = await admin();
  const cats = await prisma.menuCategory.findMany({ where: { restaurantId }, orderBy: { sortOrder: "asc" } });
  const i = cats.findIndex((c) => c.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= cats.length) return;
  [cats[i], cats[j]] = [cats[j], cats[i]];
  await prisma.$transaction(cats.map((c, idx) => prisma.menuCategory.update({ where: { id: c.id }, data: { sortOrder: idx } })));
  revalidatePath("/staff/admin/menu");
  revalidateTag(MENU_TAG);
}

export async function deleteCategory(id: string) {
  const { restaurantId } = await admin();
  const c = await ownCategory(id, restaurantId);
  await prisma.menuCategory.delete({ where: { id: c.id } });
  revalidatePath("/staff/admin/menu");
  revalidateTag(MENU_TAG);
}

async function setSugarIce(menuItemId: string, enabled: boolean, tx: Prisma.TransactionClient = prisma) {
  const names = SUGAR_ICE_OPTIONS.map((o) => o.name);
  await tx.itemOption.deleteMany({ where: { menuItemId, name: { in: names } } });
  if (enabled) {
    await tx.itemOption.createMany({
      data: SUGAR_ICE_OPTIONS.map((o, i) => ({ menuItemId, name: o.name, choices: [...o.choices], sortOrder: i })),
    });
  }
}

export async function createItem(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/menu", async () => {
    const { restaurantId } = await admin();
    const c = await ownCategory(str(fd, "categoryId"), restaurantId);
    const name = requiredStr(fd, "name", "Item name");
    const last = await prisma.menuItem.findFirst({ where: { categoryId: c.id }, orderBy: { sortOrder: "desc" } });
    await prisma.$transaction(async (tx) => {
      const item = await tx.menuItem.create({
        data: {
          categoryId: c.id,
          name,
          price: price(fd),
          description: str(fd, "description").slice(0, 300) || null,
          imageUrl: optionalUrl(fd, "imageUrl"),
          sortOrder: (last?.sortOrder ?? -1) + 1,
        },
      });
      await setSugarIce(item.id, fd.get("sugarIce") === "on", tx);
    });
    return `Added “${name}”`;
  });
}

export async function updateItem(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/menu", async () => {
    const { restaurantId } = await admin();
    const item = await ownItem(str(fd, "id"), restaurantId);
    const categoryId = str(fd, "categoryId");
    if (categoryId && categoryId !== item.categoryId) await ownCategory(categoryId, restaurantId);
    await prisma.$transaction(async (tx) => {
      await tx.menuItem.update({
        where: { id: item.id },
        data: {
          name: requiredStr(fd, "name", "Item name"),
          price: price(fd),
          description: str(fd, "description").slice(0, 300) || null,
          imageUrl: optionalUrl(fd, "imageUrl"),
          categoryId: categoryId || item.categoryId,
        },
      });
      await setSugarIce(item.id, fd.get("sugarIce") === "on", tx);
    });
  });
}

export async function setItemAvailable(id: string, available: boolean) {
  const { restaurantId } = await admin();
  const item = await ownItem(id, restaurantId);
  await prisma.menuItem.update({ where: { id: item.id }, data: { available } });
  revalidatePath("/staff/admin/menu");
  revalidateTag(MENU_TAG);
}

export async function deleteItem(id: string) {
  const { restaurantId } = await admin();
  const item = await ownItem(id, restaurantId);
  // Past order lines keep their name/price snapshot (menuItemId is set to null).
  await prisma.menuItem.delete({ where: { id: item.id } });
  revalidatePath("/staff/admin/menu");
  revalidateTag(MENU_TAG);
}

// ---------- Staff ----------

function role(fd: FormData): StaffRole {
  const r = str(fd, "role");
  if (!(r in StaffRole)) throw new FormError("Pick a role.");
  if (r === "KITCHEN") throw new FormError("The kitchen screen has been removed. Pick Waiter or Admin.");
  return r as StaffRole;
}

function pin(fd: FormData): string {
  const p = str(fd, "pin");
  if (!isValidPin(p)) throw new FormError("PIN must be 4–8 digits.");
  return hashPin(p);
}

export async function createStaff(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/staff", async () => {
    const { branchId } = await admin();
    const name = requiredStr(fd, "name", "Name", 60);
    const hashed = pin(fd);
    if (await prisma.staff.findFirst({ where: { branchId, pin: hashed } })) {
      throw new FormError("Someone already uses that PIN — pick another.");
    }
    await prisma.staff.create({ data: { branchId, name, role: role(fd), pin: hashed } });
    return `Added ${name}`;
  });
}

export async function resetStaffPin(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/staff", async () => {
    const { branchId } = await admin();
    const id = str(fd, "id");
    const hashed = pin(fd);
    const clash = await prisma.staff.findFirst({ where: { branchId, pin: hashed, NOT: { id } } });
    if (clash) throw new FormError("Someone already uses that PIN — pick another.");
    const res = await prisma.staff.updateMany({ where: { id, branchId }, data: { pin: hashed } });
    if (!res.count) throw new FormError("Staff member not found.");
    return "PIN updated";
  });
}

export async function deleteStaff(id: string): Promise<FormState> {
  return handle("/staff/admin/staff", async () => {
    const { staff, branchId } = await admin();
    if (id === staff.id) throw new FormError("You can't remove yourself.");
    const target = await prisma.staff.findFirst({ where: { id, branchId } });
    if (!target) throw new FormError("Staff member not found.");
    if (target.role === "ADMIN" && (await prisma.staff.count({ where: { branchId, role: "ADMIN" } })) <= 1) {
      throw new FormError("Keep at least one admin.");
    }
    await prisma.staff.delete({ where: { id } });
    return `Removed ${target.name}`;
  });
}

// ---------- Reviews ----------

export async function setNotePublished(reviewId: string, published: boolean) {
  const { branchId } = await admin();
  await prisma.review.updateMany({
    where: { id: reviewId, order: { table: { branchId } } },
    data: { notePublished: published },
  });
  revalidatePath("/staff/admin/reviews");
  revalidateTag(MENU_TAG);
  revalidatePath("/");
  revalidateTag(MENU_TAG);
}

// ---------- Tables ----------

const newToken = () => randomBytes(12).toString("base64url");

export async function createTable(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/tables", async () => {
    const { branchId } = await admin();
    const number = Number(str(fd, "number"));
    if (!Number.isInteger(number) || number < 1 || number > 999) throw new FormError("Table number must be 1–999.");
    await prisma.table.create({ data: { branchId, number, qrToken: newToken() } });
    return `Added table ${number}`;
  });
}

export async function regenerateTableQr(tableId: string) {
  const { branchId } = await admin();
  await prisma.table.updateMany({ where: { id: tableId, branchId }, data: { qrToken: newToken() } });
  revalidatePath("/staff/admin/tables");
  revalidateTag(MENU_TAG);
}

// ---------- Settings ----------

export async function updateRestaurant(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/settings", async () => {
    const { restaurantId } = await admin();
    const hex = (key: string, label: string) => {
      const v = str(fd, key);
      if (!/^#[0-9a-fA-F]{6}$/.test(v)) throw new FormError(`${label} must be a hex color like #0022C2.`);
      return v;
    };
    const wifiName = str(fd, "wifiName");
    const wifiPassword = String(fd.get("wifiPassword") ?? ""); // not trimmed: spaces can be part of a password
    if (wifiName.length > 32) throw new FormError("Wi-Fi name can be at most 32 characters.");
    if (wifiPassword && (wifiPassword.length < 8 || wifiPassword.length > 63)) throw new FormError("Wi-Fi password must be 8–63 characters (or leave it empty for an open network).");
    const paybill = str(fd, "paybillNumber");
    if (paybill && !/^\d{5,7}$/.test(paybill)) throw new FormError("Paybill number should be 5–7 digits.");
    const account = str(fd, "paybillAccount");
    if (account && !/^[A-Za-z0-9 -]{1,20}$/.test(account)) throw new FormError("Account number can use up to 20 letters, digits, spaces or dashes.");
    const accountName = str(fd, "paybillAccountName");
    if (accountName.length > 60) throw new FormError("Account name can be at most 60 characters.");
    const till = str(fd, "tillNumber");
    if (till && !/^\d{5,10}$/.test(till)) throw new FormError("Till number should be 5–10 digits.");
    await prisma.restaurant.update({
      where: { id: restaurantId },
      data: {
        name: requiredStr(fd, "name", "Name", 60),
        paybillNumber: paybill || null,
        // an account number only makes sense together with a Paybill
        paybillAccount: paybill ? account || null : null,
        paybillAccountName: paybill ? accountName || null : null,
        tillNumber: till || null,
        themePrimary: hex("themePrimary", "Primary color"),
        themeAccent: hex("themeAccent", "Accent color"),
        logoUrl: optionalUrl(fd, "logoUrl"),
        wallpaperUrl: optionalUrl(fd, "wallpaperUrl"),
        wifiName: wifiName || null,
        // a password only makes sense together with a network name
        wifiPassword: wifiName ? wifiPassword || null : null,
      },
    });
  });
}


// ---------- Menu photos (uploaded) ----------

/** Forget stored pictures of this item that are neither on the menu nor the one just saved. */
async function dropUnusedPhotos(tx: Prisma.TransactionClient, itemId: string, currentUrl: string | null, keepId: string) {
  const inUse = currentUrl?.startsWith("/api/menu-image/") ? currentUrl.slice("/api/menu-image/".length) : null;
  await tx.menuImage.deleteMany({ where: { menuItemId: itemId, id: { notIn: [keepId, ...(inUse ? [inUse] : [])] } } });
}

const MAX_UPLOAD_BYTES = 2.5 * 1024 * 1024;

/** What kind of picture these bytes really are (never trust the file name or the browser's claim). */
function imageType(b: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length > 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** The admin's own picture for an item (the form sends it already shrunk). It goes straight onto the menu. */
export async function uploadItemPhoto(itemId: string, fd: FormData): Promise<{ ok: boolean; message: string; url?: string }> {
  try {
    const { restaurantId } = await admin();
    const item = await prisma.menuItem.findFirst({ where: { id: String(itemId), category: { restaurantId } } });
    if (!item) return { ok: false, message: "Item not found." };
    const file = fd.get("photo");
    if (!(file instanceof File) || file.size === 0) return { ok: false, message: "Choose a picture first." };
    if (file.size > MAX_UPLOAD_BYTES) return { ok: false, message: "That picture is too big. Choose one under 2.5 MB." };
    const data = Buffer.from(await file.arrayBuffer());
    const contentType = imageType(data);
    if (!contentType) return { ok: false, message: "Only JPG, PNG or WebP pictures can be used." };
    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.menuImage.create({ data: { menuItemId: item.id, contentType, data }, select: { id: true } });
      const url = `/api/menu-image/${created.id}`;
      await tx.menuItem.update({ where: { id: item.id }, data: { imageUrl: url } });
      await dropUnusedPhotos(tx, item.id, url, created.id);
      return { id: created.id, url };
    });
    revalidatePath("/staff/admin/menu");
    revalidateTag(MENU_TAG);
    return { ok: true, message: "Photo saved", url: row.url };
  } catch (e) {
    if (e instanceof FormError || e instanceof AuthError) return { ok: false, message: e.message };
    throw e;
  }
}

/**
 * Void an order from Admin → Voids: it leaves the waiter screen, never counts as a sale (paid ones drop out of
 * the sales figures too), and the reason and who did it are kept.
 */
export async function voidOrder(orderId: string, reason: string): Promise<FormState> {
  return handle("/staff/admin/voids", async () => {
    const { staff, branchId } = await admin();
    if (!(VOID_REASONS as readonly string[]).includes(reason)) throw new FormError("Choose a reason.");
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      const res = await tx.order.updateMany({
        where: {
          id: orderId,
          table: { branchId },
          // Open orders, or a paid one (even if its table was already cleared): sales only count status PAID.
          OR: [{ closedAt: null, status: { not: "CANCELLED" } }, { status: "PAID" }],
        },
        data: { status: "CANCELLED", closedAt: now, voidedAt: now, voidedBy: staff.name, voidReason: reason },
      });
      if (res.count === 0) throw new FormError("This order can't be voided (already voided or cleared).");
      // A mistake or a changed mind never used the items, so they go back on the count. A guest who left without paying did.
      if (STOCK_RETURNED_FOR.includes(reason)) await returnStock(tx, orderId, staff.name);
    });
    return "Order voided";
  });
}

/** Void reasons where the items were never used, so counted items return to the shelf count. */
const STOCK_RETURNED_FOR: string[] = [VOID_REASONS[1], VOID_REASONS[2], VOID_REASONS[3]];

// ---------- Inventory ----------

const intField = (fd: FormData, key: string, label: string, min: number, max: number): number => {
  const raw = str(fd, key);
  if (!/^-?\d+$/.test(raw)) throw new FormError(`${label} must be a whole number.`);
  const n = Number(raw);
  if (n < min || n > max) throw new FormError(`${label} must be between ${min} and ${max}.`);
  return n;
};

/** Start counting an item: one number for the whole item, or one per choice of an option (e.g. each donut flavour). */
export async function startTracking(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/inventory", async () => {
    const { staff, restaurantId } = await admin();
    const item = await prisma.menuItem.findFirst({ where: { id: str(fd, "itemId"), category: { restaurantId } }, include: { options: true, stock: true } });
    if (!item) throw new FormError("Choose an item to count.");
    if (item.trackStock) throw new FormError(`${item.name} is already counted.`);
    const qty = intField(fd, "qty", "Starting count", 0, 100000);
    const lowAt = intField(fd, "lowAt", "Low at", 0, 100000);
    const targetQty = str(fd, "targetQty") === "" ? 0 : intField(fd, "targetQty", "Order up to", 0, 100000);
    if (targetQty > 0 && targetQty <= lowAt) throw new FormError("“Order up to” must be higher than “Low at”.");
    const by = str(fd, "by");
    const option = by ? item.options.find((o) => o.name === by) : null;
    if (by && !option) throw new FormError("That option isn't on this item.");
    const variants = option ? option.choices : [""];
    await prisma.$transaction(async (tx) => {
      await tx.menuItem.update({ where: { id: item.id }, data: { trackStock: true, stockOption: option?.name ?? null } });
      for (const variant of variants) {
        await tx.stockLevel.upsert({ where: { menuItemId_variant: { menuItemId: item.id, variant } }, create: { menuItemId: item.id, variant, qty, lowAt, targetQty }, update: { qty, lowAt, targetQty } });
        await tx.stockMovement.create({ data: { menuItemId: item.id, itemName: item.name, variant, delta: qty, qtyAfter: qty, reason: "COUNT", note: "Starting count", staffName: staff.name } });
      }
    });
    return `Now counting ${item.name}.`;
  });
}

/** Restock, write off waste, or set the count to what was counted; optionally change the low-stock and "order up to" numbers. */
export async function adjustStock(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/inventory", async () => {
    const { staff, restaurantId } = await admin();
    const level = await prisma.stockLevel.findFirst({ where: { id: str(fd, "levelId"), menuItem: { category: { restaurantId } } } });
    if (!level) throw new FormError("Item not found.");
    const lowAt = str(fd, "lowAt") === "" ? level.lowAt : intField(fd, "lowAt", "Low at", 0, 100000);
    const targetQty = str(fd, "targetQty") === "" ? level.targetQty : intField(fd, "targetQty", "Order up to", 0, 100000);
    if (targetQty > 0 && targetQty <= lowAt) throw new FormError("“Order up to” must be higher than “Low at”.");
    const levels = lowAt !== level.lowAt || targetQty !== level.targetQty ? { lowAt, targetQty } : null;
    const mode = str(fd, "mode");
    if (str(fd, "qty") === "") {
      if (!levels) throw new FormError("Enter a number.");
      await prisma.stockLevel.update({ where: { id: level.id }, data: levels });
      return "Saved.";
    }
    if (mode !== "restock" && mode !== "waste" && mode !== "count") throw new FormError("Choose what to do.");
    const qty = intField(fd, "qty", "Quantity", mode === "count" ? 0 : 1, 100000);
    try {
      await prisma.$transaction(async (tx) => {
        if (levels) await tx.stockLevel.update({ where: { id: level.id }, data: levels });
        await changeStock(tx, level.id, { mode, qty, note: str(fd, "note"), staffName: staff.name });
      });
    } catch (e) {
      if (e instanceof StockError) throw new FormError(e.message);
      throw e;
    }
    return mode === "restock" ? "Restocked." : mode === "waste" ? "Waste recorded." : "Count saved.";
  });
}

/** A delivery arrived: add it to the count, with who supplied it and what one cost, so the cost average and stock value stay right. */
export async function receiveDelivery(_: FormState, fd: FormData): Promise<FormState> {
  return handle("/staff/admin/inventory", async () => {
    const { staff, restaurantId } = await admin();
    const level = await prisma.stockLevel.findFirst({ where: { id: str(fd, "levelId"), menuItem: { category: { restaurantId } } }, include: { menuItem: { select: { name: true } } } });
    if (!level) throw new FormError("Choose the item that arrived.");
    const qty = intField(fd, "qty", "Quantity", 1, 100000);
    const unitCost = str(fd, "unitCost") === "" ? null : intField(fd, "unitCost", "Cost per unit", 0, 1_000_000);
    const supplier = str(fd, "supplier").slice(0, 60);
    await prisma.$transaction((tx) => changeStock(tx, level.id, { mode: "restock", qty, unitCost, supplier, note: str(fd, "note"), staffName: staff.name }));
    return `${qty} × ${level.variant ? `${level.menuItem.name} · ${level.variant}` : level.menuItem.name} received.`;
  });
}

/** Stop counting an item. Its history stays in the log; the item goes back to being sold without a limit. */
export async function stopTracking(itemId: string): Promise<FormState> {
  return handle("/staff/admin/inventory", async () => {
    const { restaurantId } = await admin();
    const item = await ownItem(itemId, restaurantId);
    await prisma.$transaction([
      prisma.stockLevel.deleteMany({ where: { menuItemId: item.id } }),
      prisma.menuItem.update({ where: { id: item.id }, data: { trackStock: false, stockOption: null } }),
    ]);
    return `${item.name} is no longer counted.`;
  });
}
