-- CreateTable
CREATE TABLE "OralSpeechUsage" (
    "scope" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "chars" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OralSpeechUsage_pkey" PRIMARY KEY ("scope","month")
);
