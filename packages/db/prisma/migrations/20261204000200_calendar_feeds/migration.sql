-- P04: revocable .ics calendar feeds and a per-event calendar revision.

CREATE TYPE "CalendarFeedScope" AS ENUM ('GUILD', 'SERIES', 'PERSONAL');

ALTER TABLE "Event" ADD COLUMN "calendarSequence" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "CalendarFeed" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "scope" "CalendarFeedScope" NOT NULL,
    "seriesId" TEXT,
    "discordUserId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "createdByDiscordId" TEXT NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "lastAccessedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CalendarFeed_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CalendarFeed_tokenHash_key" ON "CalendarFeed"("tokenHash");
CREATE INDEX "CalendarFeed_guildId_scope_idx" ON "CalendarFeed"("guildId", "scope");
CREATE INDEX "CalendarFeed_guildId_discordUserId_idx" ON "CalendarFeed"("guildId", "discordUserId");
