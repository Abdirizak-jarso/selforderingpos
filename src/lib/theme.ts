import type { CSSProperties } from "react";

function hexToRgb(hex: string): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  if (Number.isNaN(n) || full.length !== 6) return "";
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/** CSS variables consumed by the `brand` / `blush` Tailwind colors. */
export function themeStyle(r: { themePrimary: string; themeAccent: string }): CSSProperties {
  const style: Record<string, string> = {};
  const primary = hexToRgb(r.themePrimary);
  const accent = hexToRgb(r.themeAccent);
  if (primary) style["--brand"] = primary;
  if (accent) style["--blush"] = accent;
  return style as CSSProperties;
}
