-- Q08: scheduled publication of draft events.
-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "publishAt" TIMESTAMP(3),
ADD COLUMN     "publishAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "publishLastError" TEXT,
ADD COLUMN     "publishScheduledBy" TEXT;

-- CreateIndex
CREATE INDEX "Event_publishAt_idx" ON "Event"("publishAt");

