// Renders the app icons from public/riversidecoffee-logo.svg (run: node scripts/make_icons.mjs).
// "any" icons: the logo on a cream square. "maskable": the logo smaller, inside the safe zone, so Android can crop it to a circle
// or rounded square without cutting the lettering. Output: public/icons/*.png
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const svg = readFileSync(resolve(root, "public/riversidecoffee-logo.svg"), "utf8");
const out = resolve(root, "public/icons");
mkdirSync(out, { recursive: true });
const CREAM = "#F7F1E8";

// [file, pixel size, logo share of the square]
const icons = [
  ["icon-192.png", 192, 0.86],
  ["icon-512.png", 512, 0.86],
  ["icon-maskable-512.png", 512, 0.62], // everything important inside the central 80% circle
  ["apple-touch-icon.png", 180, 0.86],
];

const browser = await chromium.launch();
for (const [file, size, share] of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const logo = Math.round(size * share);
  await page.setContent(
    `<style>html,body{margin:0;background:${CREAM}}body{width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center}
     svg{width:${logo}px;height:${logo}px;display:block}</style>${svg}`,
  );
  await page.screenshot({ path: resolve(out, file), omitBackground: false });
  await page.close();
  console.log(`wrote public/icons/${file} (${size}x${size})`);
}
await browser.close();
