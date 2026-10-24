-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "requestId" TEXT,
ADD COLUMN     "seatingId" TEXT;

-- AlterTable
ALTER TABLE "Table" ADD COLUMN     "seatingId" TEXT;

-- CreateTable
CREATE TABLE "SeatDevice" (
    "id" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "seatingId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SeatDevice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SeatDevice_tokenHash_key" ON "SeatDevice"("tokenHash");

-- CreateIndex
CREATE INDEX "SeatDevice_tableId_seatingId_idx" ON "SeatDevice"("tableId", "seatingId");

-- CreateIndex
CREATE INDEX "Order_seatingId_idx" ON "Order"("seatingId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_seatingId_requestId_key" ON "Order"("seatingId", "requestId");

-- AddForeignKey
ALTER TABLE "SeatDevice" ADD CONSTRAINT "SeatDevice_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "Table"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: tables that are occupied right now get a seating, and their open orders join it.
UPDATE "Table" SET "seatingId" = md5(random()::text || id) WHERE status = 'CLAIMED' AND "seatingId" IS NULL;
UPDATE "Order" o SET "seatingId" = t."seatingId" FROM "Table" t WHERE o."tableId" = t.id AND o."closedAt" IS NULL AND t."seatingId" IS NOT NULL;
