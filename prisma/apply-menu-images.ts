/**
 * Point existing menu items at their photos. Safe to re-run: it only sets `imageUrl` on items whose
 * category + name are listed in menu-images.ts, and never creates, deletes or re-prices anything.
 * Run with:  npm run db:images
 */
import { PrismaClient } from "@prisma/client";
import { menuImageUrl } from "./menu-images";

const prisma = new PrismaClient();

async function main() {
  const items = await prisma.menuItem.findMany({ include: { category: { select: { name: true } } } });
  let set = 0;
  for (const item of items) {
    const url = menuImageUrl(item.category.name, item.name);
    if (url && item.imageUrl !== url) {
      await prisma.menuItem.update({ where: { id: item.id }, data: { imageUrl: url } });
      set++;
    }
  }
  const withPhoto = items.filter((i) => menuImageUrl(i.category.name, i.name)).length;
  console.log(`Menu photos: ${withPhoto} of ${items.length} items have a photo (${set} updated).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
