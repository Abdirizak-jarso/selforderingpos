-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedBy" TEXT;

-- CreateIndex
CREATE INDEX "Order_voidedAt_idx" ON "Order"("voidedAt");
