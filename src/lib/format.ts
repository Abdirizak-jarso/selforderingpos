export function kes(amount: number): string {
  return `KES ${amount.toLocaleString("en-KE")}`;
}

export type SelectedOptions = Record<string, string>;

// Postgres JSONB doesn't keep key order, so put the familiar ones first.
const OPTION_ORDER = ["Sugar level", "Ice level"];

/** Selected options as [name, choice] pairs in a stable, readable order. */
export function optionEntries(options: unknown): [string, string][] {
  if (!options || typeof options !== "object") return [];
  const rank = (k: string) => (OPTION_ORDER.includes(k) ? OPTION_ORDER.indexOf(k) : OPTION_ORDER.length);
  return Object.entries(options as SelectedOptions).sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
}

export function optionSummary(options: unknown): string {
  return optionEntries(options)
    .map(([k, v]) => `${k.replace(/ level$/i, "")}: ${v}`)
    .join(" · ");
}

/** "Table 4", or "Takeaway" for the built-in counter (table number 0). */
export const tableLabel = (number: number): string => (number === 0 ? "Takeaway" : `Table ${number}`);

export const TIMEZONE = "Africa/Nairobi";

export function timeOf(date: Date | string): string {
  return new Date(date).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit", timeZone: TIMEZONE });
}

export function minutesAgo(date: Date | string): string {
  const mins = Math.floor((Date.now() - new Date(date).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m ago`;
}

/** Start/end of "today" in Nairobi (UTC+3, no DST) as UTC instants. */
export function todayRange(now = new Date()): { start: Date; end: Date } {
  const offsetMs = 3 * 3600_000;
  const local = new Date(now.getTime() + offsetMs);
  const startUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offsetMs;
  return { start: new Date(startUtc), end: new Date(startUtc + 24 * 3600_000) };
}

/** Preselected choice for an item option (e.g. "100%" sugar, "Normal" ice). */
export function defaultChoice(choices: string[]): string {
  return choices.find((c) => c === "Normal" || c === "100%") ?? choices[0];
}

/** Extra KES a choice adds to the item price, written in the label, e.g. "With Lotus (+50)" -> 50. */
export function choiceSurcharge(choice: string): number {
  const m = /\(\+(\d+)\)$/.exec(choice);
  return m ? Number(m[1]) : 0;
}
