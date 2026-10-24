/** One short line per item, shown under its name on the guest menu. Keyed "Category|Name" first, then by name alone. Admin edits always win. */
const byName: Record<string, string> = {};

const byCategory: Record<string, string> = {};

export function menuDescription(category: string, name: string): string | undefined {
  return byCategory[`${category}|${name}`] ?? byName[name];
}
