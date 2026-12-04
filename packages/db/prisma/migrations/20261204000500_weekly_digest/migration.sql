-- P07: pinned weekly digest per channel.
-- CreateTable
CREATE TABLE "WeeklyDigest" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "messageId" TEXT,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "contentHash" TEXT,
    "lastEditedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdByDiscordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyDigest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WeeklyDigest_nextAttemptAt_idx" ON "WeeklyDigest"("nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "WeeklyDigest_guildId_channelId_key" ON "WeeklyDigest"("guildId", "channelId");

