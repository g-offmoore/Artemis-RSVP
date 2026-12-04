-- Q04: Discord scheduled event mirror
-- AlterTable
ALTER TABLE "GuildSettings" ADD COLUMN     "nativeEventsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "NativeEventMirror" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "remoteId" TEXT,
    "remoteStatus" TEXT,
    "syncedHash" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NativeEventMirror_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NativeEventMirror_eventId_key" ON "NativeEventMirror"("eventId");

-- CreateIndex
CREATE INDEX "NativeEventMirror_guildId_idx" ON "NativeEventMirror"("guildId");

-- AddForeignKey
ALTER TABLE "NativeEventMirror" ADD CONSTRAINT "NativeEventMirror_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

