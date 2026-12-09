-- AlterTable
ALTER TABLE "Card" ADD COLUMN     "answerImageId" UUID,
ADD COLUMN     "questionImageId" UUID;

-- CreateTable
CREATE TABLE "CardImage" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardImage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CardImage_ownerId_idx" ON "CardImage"("ownerId");

-- CreateIndex
CREATE INDEX "CardImage_createdAt_idx" ON "CardImage"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Card_questionImageId_key" ON "Card"("questionImageId");

-- CreateIndex
CREATE UNIQUE INDEX "Card_answerImageId_key" ON "Card"("answerImageId");

-- AddForeignKey
ALTER TABLE "Card" ADD CONSTRAINT "Card_questionImageId_fkey" FOREIGN KEY ("questionImageId") REFERENCES "CardImage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Card" ADD CONSTRAINT "Card_answerImageId_fkey" FOREIGN KEY ("answerImageId") REFERENCES "CardImage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CardImage" ADD CONSTRAINT "CardImage_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

