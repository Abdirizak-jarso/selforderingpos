import { PrismaClient, StaffRole } from "@prisma/client";
import { randomBytes } from "crypto";
import { hashPin } from "../src/lib/pin";

const prisma = new PrismaClient();

type Option = { name: string; choices: string[] };
type Item = { name: string; price: number; options?: Option[] };

const item = (name: string, price: number, options?: Option[]): Item => ({ name, price, options });
const pick = (name: string, choices: string[]): Option => ({ name, choices });

// Prices are KES, from the printed menu.
const MENU: [string, Item[]][] = [
  ["Black Coffee", [
    item("Espresso", 290),
    item("Americano", 330),
    item("Cold Brew", 390),
    item("Pour Over", 500, [pick("Method", ["V60", "Chemex", "Kalita"])]),
  ]],
  ["Coffee w/ Milk", [
    item("Signature Latte", 550, [pick("Flavor", ["Spanish", "Vanilla", "Caramel"])]),
    item("Macchiato", 390),
    item("Cappuccino", 390),
    item("Flat White", 390),
    item("Caffé Latté", 390),
    item("Cortado", 390),
    item("Mocha", 450),
    item("Decaf", 550),
  ]],
  ["Mocktails", [
    item("Virgin Passion Colada", 650),
    item("Classic Mocktail", 550),
    item("Strawberry Mocktail", 550),
    item("RSC Fruity", 650),
  ]],
  ["Signature Breakfast", [
    item("Full English Breakfast", 990),
    item("Fruit & Nut Granola Bowl", 790),
    item("Korean Eggdrop Sandwich", 790),
    item("Omelette & Toast", 690),
    item("Classic French Toast", 990),
    item("Sausages (2 pcs)", 300),
    item("Samosas (2 pcs)", 300),
  ]],
  ["Bakery", [
    item("Butter Croissant", 350),
    item("Almond Croissant", 450),
    item("Pain au Chocolat", 450),
    item("Cinnamon Roll", 450),
    item("Cookie Choco Chip", 350),
    item("Donut", 350, [pick("Flavor", ["Caramel", "Pistachio", "Blueberry"])]),
    item("Waffles", 550, [pick("Flavor", ["Caramel", "Chocolate"])]),
    item("Spanish Milkcake", 900),
  ]],
  ["Sandwiches", [
    item("Hot Honey Chicken", 900),
    item("Philly Cheese Chicken", 1000),
    item("Philly Cheese Steak", 1100),
    item("Chicken and Mayo", 850),
    item("Grilled Cheese", 550),
    item("Chicken Pesto", 1200),
  ]],
  ["Kitchen", [
    item("Caesar Salad", 800),
    item("Burrito", 1100, [pick("Filling", ["Chicken", "Beef"])]),
    item("Pasta Alfredo", 1500),
    item("Shrimp Alfredo", 2000),
  ]],
  ["Bowls", [
    item("Teriyaki Chicken Bowl", 1490, [pick("Served with", ["Rice", "Quinoa"])]),
    item("Teriyaki Beef Bowl", 1490, [pick("Served with", ["Rice", "Quinoa"])]),
    item("Halloumi Bowl", 1590, [pick("Served with", ["Rice", "Quinoa"])]),
  ]],
  ["Non-Coffee", [
    item("Iced Karak", 750),
    item("Matcha Latte", 700, [pick("Flavor", ["Vanilla", "White Chocolate"])]),
    item("Milkshake", 650, [pick("Flavor", ["Chocolate", "Vanilla"])]),
    item("Hot Chocolate", 450),
    item("Tea", 400, [pick("Type", ["Mixed", "Masala", "Karak"])]),
  ]],
  ["Water", [
    item("Water 500ml", 250, [pick("Type", ["Still", "Sparkling"])]),
    item("Water 1000ml", 350, [pick("Type", ["Still", "Sparkling"])]),
  ]],
  ["Add-Ons", [
    item("Espresso Shot", 150),
    item("Syrup", 150),
    item("Oat Milk", 150),
    item("Add Chicken", 300),
    item("Quinoa", 350),
  ]],
];

// Categories that are not food. The guest pop-up recommends the most expensive items from the others.
const NOT_RECOMMENDED = new Set(["Black Coffee", "Coffee w/ Milk", "Mocktails", "Non-Coffee", "Water", "Add-Ons"]);

const token = () => randomBytes(12).toString("base64url");

async function main() {
  const existing = await prisma.restaurant.findFirst({ where: { name: "Riverside Coffee" } });
  if (existing) {
    console.log("Riverside Coffee already seeded — skipping. Run `npx prisma migrate reset` to reseed from scratch.");
    return;
  }

  const restaurant = await prisma.restaurant.create({
    data: {
      name: "Riverside Coffee",
      themePrimary: "#0022C2",
      themeAccent: "#C9D3FF",
      logoUrl: "/riversidecoffee-logo.svg",
      // Payment details are set by the owner in Admin -> Settings.
    },
  });

  const branch = await prisma.branch.create({
    data: { restaurantId: restaurant.id, name: "Riverside Coffee Main" },
  });

  for (let n = 1; n <= 6; n++) {
    await prisma.table.create({ data: { branchId: branch.id, number: n, qrToken: token() } });
  }

  const staff: [string, string, StaffRole][] = [
    ["Admin", "1234", "ADMIN"],
    ["Waiter", "1111", "WAITER"],
  ];
  for (const [name, pin, role] of staff) {
    await prisma.staff.create({ data: { branchId: branch.id, name, pin: hashPin(pin), role } });
  }

  for (const [ci, [categoryName, items]] of MENU.entries()) {
    const category = await prisma.menuCategory.create({
      data: { restaurantId: restaurant.id, name: categoryName, sortOrder: ci, recommend: !NOT_RECOMMENDED.has(categoryName) },
    });
    for (const [ii, item] of items.entries()) {
      const options = item.options ?? [];
      await prisma.menuItem.create({
        data: {
          categoryId: category.id,
          name: item.name,
          price: item.price,
          available: true,
          sortOrder: ii,
          options: options.length ? { create: options.map((o, i) => ({ ...o, sortOrder: i })) } : undefined,
        },
      });
    }
  }

  const itemCount = MENU.reduce((n, [, items]) => n + items.length, 0);
  console.log(`Seeded Riverside Coffee: 1 branch, 6 tables, 2 staff, ${MENU.length} categories, ${itemCount} items.`);
  console.log("Staff PINs — Admin 1234, Waiter 1111 (change these in the admin view, or set your own with `npm run db:pins`).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
