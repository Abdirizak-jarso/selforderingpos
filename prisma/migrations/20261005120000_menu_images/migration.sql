-- CreateTable
CREATE TABLE "MenuImage" (
    "id" TEXT NOT NULL,
    "menuItemId" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MenuImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MenuImage_menuItemId_idx" ON "MenuImage"("menuItemId");

-- CreateIndex
CREATE INDEX "MenuImage_createdAt_idx" ON "MenuImage"("createdAt");

-- AddForeignKey
ALTER TABLE "MenuImage" ADD CONSTRAINT "MenuImage_menuItemId_fkey" FOREIGN KEY ("menuItemId") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
