-- CreateEnum
CREATE TYPE "ImportKind" AS ENUM ('FLASHCARDS', 'ORAL');

-- CreateEnum
CREATE TYPE "OralAnswerMode" AS ENUM ('VOICE', 'TEXT');

-- AlterTable
ALTER TABLE "ImportJob" ADD COLUMN     "kind" "ImportKind" NOT NULL DEFAULT 'FLASHCARDS';

-- CreateTable
CREATE TABLE "OralSet" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OralSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OralQuestion" (
    "id" UUID NOT NULL,
    "setId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "topic" TEXT,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "points" JSONB NOT NULL,
    "aiGenerated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OralQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OralSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "setId" UUID NOT NULL,
    "topic" TEXT,
    "questionIds" UUID[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "OralSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OralAttempt" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "questionId" UUID NOT NULL,
    "mode" "OralAnswerMode" NOT NULL,
    "transcript" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "grading" JSONB NOT NULL,
    "model" TEXT NOT NULL,
    "disputedAt" TIMESTAMP(3),
    "reviewScore" DOUBLE PRECISION,
    "review" JSONB,
    "reviewModel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OralAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OralSet_userId_createdAt_idx" ON "OralSet"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "OralQuestion_setId_topic_idx" ON "OralQuestion"("setId", "topic");

-- CreateIndex
CREATE UNIQUE INDEX "OralQuestion_setId_position_key" ON "OralQuestion"("setId", "position");

-- CreateIndex
CREATE INDEX "OralSession_userId_createdAt_idx" ON "OralSession"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "OralAttempt_userId_questionId_createdAt_idx" ON "OralAttempt"("userId", "questionId", "createdAt");

-- CreateIndex
CREATE INDEX "OralAttempt_userId_disputedAt_idx" ON "OralAttempt"("userId", "disputedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OralAttempt_sessionId_questionId_key" ON "OralAttempt"("sessionId", "questionId");

-- AddForeignKey
ALTER TABLE "OralSet" ADD CONSTRAINT "OralSet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OralQuestion" ADD CONSTRAINT "OralQuestion_setId_fkey" FOREIGN KEY ("setId") REFERENCES "OralSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OralSession" ADD CONSTRAINT "OralSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OralSession" ADD CONSTRAINT "OralSession_setId_fkey" FOREIGN KEY ("setId") REFERENCES "OralSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OralAttempt" ADD CONSTRAINT "OralAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OralAttempt" ADD CONSTRAINT "OralAttempt_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "OralSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OralAttempt" ADD CONSTRAINT "OralAttempt_questionId_fkey" FOREIGN KEY ("questionId") REFERENCES "OralQuestion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
