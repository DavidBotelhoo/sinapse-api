-- CreateEnum
CREATE TYPE "OralLanguage" AS ENUM ('PT_BR', 'ES_AR', 'EN');

-- AlterTable
ALTER TABLE "OralSet" ADD COLUMN     "language" "OralLanguage";
