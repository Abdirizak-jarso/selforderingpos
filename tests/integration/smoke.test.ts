import { describe, it, expect, beforeEach } from "vitest";
import { db, resetDb, seedWorld } from "../helpers/db";

describe("test harness", () => {
  beforeEach(resetDb);
  it("points at a *_test DB and seeds a realistic world", async () => {
    expect(process.env.DATABASE_URL).toMatch(/_test/);
    const w = await seedWorld();
    expect(w.tables).toHaveLength(20);
    expect(await db.staff.count()).toBe(4);
  });
});

describe("health check", () => {
  it("reports ok with the database reachable, and never leaks connection details", async () => {
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toEqual({ status: "ok", database: "ok", version: expect.any(String) });
    expect(JSON.stringify(body)).not.toMatch(/postgres|password|secret|neon|localhost/i);
  });
});

describe("robots.txt", () => {
  it("lets search engines see only the landing page, not staff, admin, APIs or table links", async () => {
    const robots = (await import("@/app/robots")).default();
    const rule = (Array.isArray(robots.rules) ? robots.rules[0] : robots.rules) as { userAgent: string; allow: string; disallow: string[] };
    expect(rule.userAgent).toBe("*");
    expect(rule.allow).toBe("/");
    expect(rule.disallow).toEqual(expect.arrayContaining(["/staff/", "/order/", "/api/"]));
  });
});
