import { readFileSync } from "fs";
import { resolve } from "path";

/** Load .env.test into process.env, OVERRIDING anything already set, then refuse to run unless it targets a *_test database. */
export function loadTestEnv() {
  const raw = readFileSync(resolve(process.cwd(), ".env.test"), "utf8");
  for (const line of raw.split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m) process.env[m[1]] = m[2];
  }
  assertTestDb();
}

export function assertTestDb() {
  for (const key of ["DATABASE_URL", "DIRECT_URL"]) {
    const url = process.env[key] ?? "";
    const db = url.split("?")[0].split("/").pop() ?? "";
    if (!db.endsWith("_test")) {
      throw new Error(`Refusing to run: ${key} points at database "${db}", not a *_test database.`);
    }
  }
}
