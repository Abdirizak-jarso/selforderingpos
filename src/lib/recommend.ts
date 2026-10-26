/**
 * The dishes the "Recommended for you" pop-up shows when a guest opens the menu: the most expensive ones that can be
 * ordered right now, from the categories the admin has switched on (food, not drinks or add-ons). Highest price first;
 * the menu's own order breaks ties, so the list never reshuffles between visits.
 */
type Pickable = { id: string; price: number; available: boolean };
type PickableCategory<T extends Pickable> = { recommend: boolean; items: T[] };

export const RECOMMENDATIONS = 3;

export function pickRecommendations<T extends Pickable>(menu: PickableCategory<T>[], count = RECOMMENDATIONS): T[] {
  const candidates = menu.filter((c) => c.recommend).flatMap((c) => c.items.filter((i) => i.available && i.price > 0));
  return candidates
    .map((item, order) => ({ item, order }))
    .sort((a, b) => b.item.price - a.item.price || a.order - b.order)
    .slice(0, count)
    .map((x) => x.item);
}
