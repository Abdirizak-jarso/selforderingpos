-- AlterTable
ALTER TABLE "StockLevel" ADD COLUMN     "targetQty" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "unitCost" INTEGER;

-- AlterTable
ALTER TABLE "StockMovement" ADD COLUMN     "supplier" TEXT,
ADD COLUMN     "unitCost" INTEGER;
