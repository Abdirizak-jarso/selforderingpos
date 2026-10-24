/**
 * Which photo (public/menu/<file>.jpg) belongs to which menu item, keyed by "Category/Item name". Sized items
 * ("Iced Latte (Small)") use the entry for the name without the size. Items not listed here show the plain
 * placeholder tile. Riverside Coffee has no photos yet; add entries here, drop the files in public/menu/, then run
 * `npm run db:images`.
 */
export const MENU_IMAGES: Record<string, string> = {};

export const menuImageUrl = (category: string, item: string): string | null => {
  const file = MENU_IMAGES[`${category}/${item}`] ?? MENU_IMAGES[`${category}/${item.replace(/ \([^)]*\)$/, "")}`];
  return file ? `/menu/${file}.jpg` : null;
};
