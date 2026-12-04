-- P05: reusable event templates and idempotency keys for copy operations.
-- CreateTable
CREATE TABLE "EventTemplate" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "imageUrl" TEXT,
    "gameSystem" TEXT NOT NULL,
    "channelId" TEXT,
    "durationMinutes" INTEGER NOT NULL,
    "capacity" INTEGER,
    "shortageAlertHoursBefore" INTEGER,
    "assignmentLockOffsetMinutes" INTEGER,
    "attendeeReminderOffsetsMinutes" INTEGER[] DEFAULT ARRAY[1440]::INTEGER[],
    "attendeeReminderText" TEXT,
    "eventType" JSONB NOT NULL,
    "eligibilityRules" JSONB NOT NULL DEFAULT '[]',
    "createdByDiscordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventCopyRequest" (
    "guildId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resultId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventCopyRequest_pkey" PRIMARY KEY ("guildId","requestId")
);

-- CreateIndex
CREATE UNIQUE INDEX "EventTemplate_guildId_name_key" ON "EventTemplate"("guildId", "name");

