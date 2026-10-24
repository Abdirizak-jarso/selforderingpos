/**
 * Give menu items a one-line description. Safe to re-run: it only fills items that have none, so a description
 * written in Admin → Menu is never overwritten. Run with:  npm run db:descriptions
 */
import { PrismaClient } from "@prisma/client";
import { menuDescription } from "../src/lib/menuDescriptions";

const prisma = new PrismaClient();

async function main() {
  const items = await prisma.menuItem.findMany({ include: { category: { select: { name: true } } } });
  let set = 0;
  for (const item of items) {
    const text = menuDescription(item.category.name, item.name);
    if (text && !item.description?.trim()) {
      await prisma.menuItem.update({ where: { id: item.id }, data: { description: text } });
      set++;
    }
  }
  console.log(`Menu descriptions: ${set} added, ${items.filter((i) => !menuDescription(i.category.name, i.name) && !i.description).length} items still without one.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
