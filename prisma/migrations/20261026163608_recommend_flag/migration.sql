-- AlterTable
ALTER TABLE "MenuCategory" ADD COLUMN     "recommend" BOOLEAN NOT NULL DEFAULT true;

-- Riverside Coffee: drinks, water and add-ons are not recommended in the guest pop-up (an admin can change this under Admin -> Menu).
UPDATE "MenuCategory" SET "recommend" = false WHERE "name" IN ('Black Coffee', 'Coffee w/ Milk', 'Mocktails', 'Non-Coffee', 'Water', 'Add-Ons');
