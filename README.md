# Riverside Coffee — table ordering

QR-code table ordering for customers plus waiter and admin views for staff (there is no separate kitchen screen: the waiter handles new orders).
Next.js 14 (App Router) · TypeScript · PostgreSQL (Neon) + Prisma · Tailwind. Live updates use polling (3–4 s).

## Setup

```bash
# 1. Database: create a Neon project (pick a region close to you, e.g. AWS eu-central-1) and a database named "riversidecoffee".
#    From the Neon dashboard copy the pooled and the direct connection strings.

# 2. App
npm install
cp .env.example .env          # set DATABASE_URL (pooled), DIRECT_URL (direct) and AUTH_SECRET (long random string)
npx prisma migrate deploy     # create tables (uses DIRECT_URL)
npm run db:seed               # Riverside Coffee, 1 branch, 6 tables, full menu, 3 staff
npm run dev                   # http://localhost:3000
```

Local Postgres works too: point both `DATABASE_URL` and `DIRECT_URL` at it
(e.g. `postgresql://riverside:riverside@localhost:5432/riverside_coffee?schema=public`).

Every build (`npm run build`, so every Vercel deploy) first runs `prisma migrate deploy`, so new database columns reach the live database with the code that needs them. `DIRECT_URL` must be set in the Vercel build environment.

Vercel: `vercel.json` runs the site's functions in **Frankfurt (`fra1`)**, next to a Frankfurt Neon database. If your Neon database is in another region,
change it there to match: every page makes several database calls, and each one is slow when the two are on different continents.
Use `connection_limit=5` (not 1) in the pooled `DATABASE_URL`: with 1, all requests queue behind a single connection and pages slow down under load.

Neon notes: the waiter screens poll every few seconds, so the Neon compute stays awake while they are open —
watch compute hours on the free plan. `connect_timeout=15` in the URLs covers the first request after the compute has been idle.

For phones on the shop Wi-Fi, run `npm run dev -- -H 0.0.0.0` (or `npm run build && npm start -- -H 0.0.0.0`) and open the
admin view from the computer's LAN address (e.g. `http://192.168.1.20:3000`), or set `PUBLIC_BASE_URL` — QR codes encode that address.

**Seeded PINs** (change them under Admin → Staff): Admin `1234`, Waiter `1111`. Replace them on a live database with `ADMIN_PIN=… WAITER_PIN=… npm run db:pins`.
The M-Pesa **Paybill 630640, Account 112300** is seeded; change it under Admin → Settings → *How guests pay* (a till number can be used instead, but a Paybill wins when both are set).

## Routes

| Route | Who | What |
|---|---|---|
| `/order/[qrToken]` | Customer | Welcome → wait for waiter → menu → cart → live status → pay (Paybill) → review |
| `/staff/waiter` | Waiter / Admin | New-order and ready alerts (with sound), claim tables, start/ready/served, request & confirm payment, clear table |
| `/staff/admin` | Admin | Today's sales, **analytics**, menu, tables & printable QR codes, reviews moderation, staff, settings |
| `/` | Public | Average star rating and published review notes |
| `/api/health` | Anyone | `{status, database, version}`: is the site up, can it reach the database, which commit is live (no secrets) |

## Order lifecycle

`PLACED → PREPARING` (waiter: "Start preparing", after the new-order alert) `→ READY` (waiter: "Mark ready") `→ SERVED` (waiter)
`→ PAID` (waiter "Confirm payment received", after checking the M-Pesa message).
After **Served** the waiter taps **Print receipt** on the table card (two taps, because it cannot be undone). That one step marks the order
**paid**, closes it, **releases the table** for the next guests, and opens the receipt with the print dialog already started ("PAID").
The guest pays with M-Pesa to the Paybill and Account number printed on the bill and gets no payment screen on their phone; their phone moves to the
review. (Waiters can still use **Confirm payment received** and **Clear table** separately, and orders that asked for payment through the
older `AWAITING_PAYMENT` step work the same way.)

**Returning guests:** a guest whose phone already ordered here and who taps "Start a new order" is on the *waiting for a waiter* screen.
When the waiter seats the table, that phone is approved automatically if it is the first to join (and was waiting within the last
30 minutes). A leftover phone that did not ask for a table still has to wait for the waiter, so it cannot take over the next party's table.
"Clear table" closes the order (`closedAt`) and resets the table to `AVAILABLE`; the customer's phone can still leave a review for
a few hours afterwards.

## Install as an app (PWA)

Riverside Coffee can be installed like an app: its own home-screen icon, opens full-screen without browser bars, with shortcuts to Tables and Analytics.
Staff: Android Chrome ⋮ → *Install app*; iPhone/iPad Safari *Share* → *Add to Home Screen*; computer Chrome/Edge → the install icon in the
address bar (or the **Install app** button in the staff header). Admin → Settings repeats these steps. Installing needs **https** (the live
Vercel address is fine; plain `http://192.168…` on a shop network is not offered for install, but still works in the browser).

The service worker (`public/sw.js`) only keeps the app's own icons, images and static files, and shows a friendly *You're offline* page when a
page cannot load. It **never stores or answers** orders, tables, sales, sign-in or any other live data. Icons are generated from the logo with
`node scripts/make_icons.mjs`. It is off in `npm run dev` (set `NEXT_PUBLIC_ENABLE_SW=1` to try it there).

## Analytics (Admin → Analytics)

Choose Today / 7 / 30 / 90 days. The page shows revenue (with a comparison to the previous period), paid orders, average order, drinks sold,
time to pay, guest rating and cancelled orders; revenue by day; **busiest times** (weekday x hour); best sellers; sales by category;
revenue by table; and the rating spread. Every chart has a **View as table** with the exact figures.
How it is counted: a sale is an order whose payment was confirmed, on the Nairobi day it was paid (unpaid and cancelled orders are never
sales); items use the name and price saved on each order; all figures are for the signed-in admin's branch. The totals do not depend on the
database's timezone setting, and tests check that every chart adds up to the headline numbers.

## Menu photos, Wi-Fi QR and wallpaper

- **Photos:** drink photos live in `public/menu/` and are cut from the paper-menu pictures by `scripts/crop_menu_photos.py`
  (`python3 scripts/crop_menu_photos.py <folder with the menu photos>`). `prisma/menu-images.ts` says which photo belongs to which
  item; items not listed show the plain placeholder tile. Fresh installs get the photos from `npm run db:seed`; to add them to an
  existing database run `npm run db:images` (it only sets photo links, nothing else). You can also paste any image URL per item in Admin → Menu.
- **Upload your own photo:** Admin → Menu → *Edit* an item → **Upload photo** (JPG, PNG or WebP, any size: it is shrunk in the browser first). It goes
  straight onto the menu. Uploaded pictures are stored in the database (table `MenuImage`, run `npm run db:migrate` once), served from
  `/api/menu-image/<id>` and shown to guests through Next's image resizer. Items with no photo are tagged "no photo".
- **Table stand:** Admin → Settings → *Guest Wi-Fi* adds a Wi-Fi QR beside each table's menu QR in Tables & QR ("1. Connect to Wi-Fi", "2. Scan to order").
  NFC tags should be written with the same table link as the menu QR (Admin → Tables & QR → *Open customer view*).
- **Welcome wallpaper:** Admin → Settings → *Welcome wallpaper URL* puts the restaurant's own picture behind the customer's welcome screen.

## Seating, phones and the waiter's extra controls

The QR code only identifies the *table*. Each time a waiter claims a table a new **seating** starts, and a customer's phone
can order, pay or review only once it has joined that seating (an httpOnly cookie, created automatically):

- The **first phone** to open the table after the waiter claims it joins automatically.
- **Any other phone** sees "Table N is already in use" and the waiter gets an **Approve / Deny** alert on the waiter screen.
- A phone left over from the *previous* party can never join automatically, so it cannot take over the next party's table.
- **Reset phone access** (on each table card) cuts off every phone at that table, for example if a stranger scanned first.
  The live order stays; the customer's phone joins again and the waiter approves it.
- **Cancel order** (waiter, unpaid orders only) voids a mistaken order or a walk-out. It never counts as a sale, and the table can then be cleared.
- After the table is cleared, a customer's phone can still leave a review for 6 hours.

Staff sign-in is throttled in the database: 8 wrong PINs per address in 5 minutes, and 30 across all addresses in 15 minutes
(signed-in staff are not affected). A staff session ends when the person is deleted or their PIN is reset.

## Tests

```bash
cp .env.test.example .env.test   # or edit .env.test: DATABASE_URL / DIRECT_URL MUST point at a database whose name ends in _test
createdb riverside_coffee_test
npm run test:all                 # Vitest (integration) + Playwright (end to end, phones + staff screens)
npm test                         # Vitest only, ~10 s
npm run test:e2e                 # Playwright only, ~6 min (starts its own dev server on :3100, building into .next-e2e so it never disturbs `npm run dev`)
```

The test runner refuses to start unless the database name ends in `_test`, and it never reads the `DATABASE_URL` in `.env`.
Load test (busy night, 60 phones + staff screens): `npx tsx tests/load/seedLoad.ts > world.json`, then
`npm run build && npm start`, then `node tests/load/load.mjs http://localhost:3000 world.json 90` (with the same `_test` env).

## Notes

- The kitchen screen was removed. An old Kitchen account may stay in the database, but it cannot sign in (it is told to ask an admin for a Waiter account), and admins can no longer create one.

- Payment is manual only — no M-Pesa API, POS, eTIMS, or printer integrations.
- Prices are stored in whole KES; order lines snapshot the item name and price, so menu edits don't alter past orders.
- PINs are stored as HMAC hashes keyed by `AUTH_SECRET` — changing that secret invalidates all PINs (re-seed or reset them).
- The schema supports multiple restaurants/branches; the UI currently assumes staff work at a single branch.
- `public/riversidecoffee-logo.svg` is a placeholder wordmark — swap in the real logo and update Admin → Settings → Logo URL.
