-- AlterEnum
ALTER TYPE "ReviewRating" ADD VALUE 'EASY';

-- AlterTable
ALTER TABLE "StudySession" ADD COLUMN     "easyCount" INTEGER NOT NULL DEFAULT 0;
