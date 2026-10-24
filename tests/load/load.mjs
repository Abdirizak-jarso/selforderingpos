// Busy-night load: 20 tables x 3 phones polling every 3.5s, 2 waiters (3s), 1 admin page (20s).
// Usage: node tests/load/load.mjs <baseUrl> <world.json> [seconds]
import { readFileSync } from "fs";
import { createHmac } from "crypto";
import { execSync } from "child_process";

const [base, worldFile, secs = "60"] = process.argv.slice(2);
const world = JSON.parse(readFileSync(worldFile, "utf8"));
const secret = readFileSync(".env.test", "utf8").match(/AUTH_SECRET="?([^"\n]+)/)[1];
const cookie = (id) => {
  const p = `${id}.${Date.now() + 3600_000}`;
  return `riversidecoffee_staff=${p}.${createHmac("sha256", secret).update(`session:${p}`).digest("base64url")}`;
};
const stats = {};
const rec = (name, ms, ok) => {
  const s = (stats[name] ??= { lat: [], errors: 0 });
  s.lat.push(ms);
  if (!ok) s.errors++;
};
const hit = async (name, path, headers = {}) => {
  const t = performance.now();
  try {
    const r = await fetch(base + path, { headers, cache: "no-store" });
    await r.arrayBuffer();
    rec(name, performance.now() - t, r.ok);
  } catch {
    rec(name, performance.now() - t, false);
  }
};
const end = Date.now() + Number(secs) * 1000;
const loop = async (name, path, every, headers) => {
  await new Promise((r) => setTimeout(r, Math.random() * every)); // de-synchronise
  while (Date.now() < end) {
    await hit(name, path, headers);
    await new Promise((r) => setTimeout(r, every));
  }
};

const jobs = [];
world.tokens.forEach((tok, i) => {
  // phone 0 is the seated party's approved phone (full order payload); phones 1-2 are strangers/waiting phones
  jobs.push(loop("customer poll", `/api/public/table/${tok}`, 3500, i < 16 ? { cookie: `zs_${tok}=${world.deviceTokens[i]}` } : {}));
  for (let p = 1; p < 3; p++) jobs.push(loop("customer poll", `/api/public/table/${tok}`, 3500));
});
for (let i = 0; i < 2; i++) jobs.push(loop("waiter poll", "/api/staff/waiter", 3000, { cookie: cookie(world.waiter) }));
jobs.push(loop("admin sales page", "/staff/admin", 20000, { cookie: cookie(world.admin) }));

// sample DB connections while running
let maxConn = 0;
const sampler = setInterval(() => {
  try {
    const n = Number(execSync(`psql -d riverside_coffee_test -tAc "select count(*) from pg_stat_activity where datname='riverside_coffee_test' and state is not null"`).toString());
    maxConn = Math.max(maxConn, n);
  } catch {}
}, 1000);

await Promise.all(jobs);
clearInterval(sampler);
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
console.log(`\nload: ${secs}s, ${world.tokens.length * 3} customer phones + 2 waiters + 1 admin; peak DB connections: ${maxConn}`);
console.log("endpoint".padEnd(18), "reqs".padStart(6), "err".padStart(5), "p50".padStart(7), "p95".padStart(7), "p99".padStart(7), "max".padStart(7));
for (const [k, v] of Object.entries(stats))
  console.log(k.padEnd(18), String(v.lat.length).padStart(6), String(v.errors).padStart(5), ...[0.5, 0.95, 0.99, 1].map((p) => `${q(v.lat, p).toFixed(0)}ms`.padStart(7)));
