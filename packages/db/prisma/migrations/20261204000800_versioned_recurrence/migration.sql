-- Q02: versioned recurrence spec and occurrence revision
-- AlterTable
ALTER TABLE "EventSeries" ADD COLUMN     "recurrenceRevision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "recurrenceSpec" JSONB;

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "seriesDetached" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "seriesRevision" INTEGER;

