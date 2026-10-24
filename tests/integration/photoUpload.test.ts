import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld, signInAs, type World } from "../helpers/db";
import { uploadItemPhoto } from "@/app/staff/admin/actions";
import { GET as serveImage } from "@/app/api/menu-image/[id]/route";

let w: World;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(2000, 7)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3000, 3)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(3000, 3)]);
const form = (bytes: Buffer | null, name = "photo.jpg", type = "image/jpeg") => {
  const fd = new FormData();
  if (bytes) fd.set("photo", new File([new Uint8Array(bytes)], name, { type }));
  return fd;
};

beforeEach(async () => {
  await resetDb();
  w = await seedWorld({ tables: 2 });
  await signInAs(w.staff.admin.id);
});

describe("uploading a menu photo", () => {
  it("saves a JPEG, PNG or WebP onto the item straight away and serves it to anyone, cached for good", async () => {
    for (const [bytes, type] of [[JPEG, "image/jpeg"], [png, "image/png"], [webp, "image/webp"]] as const) {
      const r = await uploadItemPhoto(w.menu.espresso.id, form(bytes));
      expect(r.ok, r.message).toBe(true);
      const item = await db.menuItem.findUniqueOrThrow({ where: { id: w.menu.espresso.id } });
      expect(item.imageUrl).toBe(r.url);
      const res = await serveImage(new Request("http://x"), { params: { id: r.url!.split("/").pop()! } });
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe(type);
      expect(res.headers.get("Cache-Control")).toContain("immutable");
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
    }
    expect(await db.menuImage.count()).toBe(1); // each upload replaced the one before
  });

  it("trusts the bytes, not the file name: a script or PDF renamed .jpg is refused", async () => {
    for (const bytes of [Buffer.from("<script>alert(1)</script>".padEnd(3000, " ")), Buffer.from("%PDF-1.4".padEnd(3000, " ")), Buffer.alloc(5)]) {
      const r = await uploadItemPhoto(w.menu.espresso.id, form(bytes, "x.jpg", "image/jpeg"));
      expect(r.ok).toBe(false);
    }
    expect(await db.menuImage.count()).toBe(0);
    expect((await db.menuItem.findUniqueOrThrow({ where: { id: w.menu.espresso.id } })).imageUrl).toBeNull();
  });

  it("refuses nothing-chosen and too-big files", async () => {
    expect((await uploadItemPhoto(w.menu.espresso.id, form(null))).message).toMatch(/Choose a picture/);
    const big = Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024)]);
    expect((await uploadItemPhoto(w.menu.espresso.id, form(big))).message).toMatch(/too big/);
    expect(await db.menuImage.count()).toBe(0);
  });

  it("only an admin, and only for an item of this restaurant", async () => {
    await signInAs(w.staff.waiter.id);
    expect((await uploadItemPhoto(w.menu.espresso.id, form(JPEG))).ok).toBe(false);
    await signInAs(null);
    expect((await uploadItemPhoto(w.menu.espresso.id, form(JPEG))).ok).toBe(false);
    await signInAs(w.staff.admin.id);
    expect((await uploadItemPhoto("not-an-item", form(JPEG))).ok).toBe(false);
    expect(await db.menuImage.count()).toBe(0);
  });

  it("deleting the item removes its stored pictures", async () => {
    await uploadItemPhoto(w.menu.soldOut.id, form(JPEG));
    expect(await db.menuImage.count()).toBe(1);
    await db.menuItem.delete({ where: { id: w.menu.soldOut.id } });
    expect(await db.menuImage.count()).toBe(0);
  });

  it("an unknown picture id is a 404", async () => {
    expect((await serveImage(new Request("http://x"), { params: { id: "nope" } })).status).toBe(404);
  });
});
