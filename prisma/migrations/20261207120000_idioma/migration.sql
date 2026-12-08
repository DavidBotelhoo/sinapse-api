-- CreateEnum
CREATE TYPE "LanguagePreference" AS ENUM ('SYSTEM', 'PT_BR', 'ES_AR', 'EN');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "language" "LanguagePreference" NOT NULL DEFAULT 'SYSTEM';
