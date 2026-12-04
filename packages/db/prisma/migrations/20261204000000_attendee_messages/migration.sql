-- P02: signup confirmation DMs and configurable attendee reminders.
-- Everything is off until a server enables attendeeDmsEnabled.

ALTER TYPE "EventMessageType" ADD VALUE 'RSVP_CONFIRMATION';
ALTER TYPE "EventMessageType" ADD VALUE 'ATTENDEE_REMINDER_FANOUT';
ALTER TYPE "EventMessageType" ADD VALUE 'ATTENDEE_REMINDER';

ALTER TABLE "GuildSettings" ADD COLUMN "attendeeDmsEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "EventSeries"
  ADD COLUMN "attendeeReminderOffsetsMinutes" INTEGER[] DEFAULT ARRAY[1440]::INTEGER[],
  ADD COLUMN "attendeeReminderText" TEXT;

ALTER TABLE "Event"
  ADD COLUMN "attendeeReminderOffsetsMinutes" INTEGER[] DEFAULT ARRAY[1440]::INTEGER[],
  ADD COLUMN "attendeeReminderText" TEXT;

ALTER TABLE "RSVP"
  ADD COLUMN "signupVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "remindersMuted" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "MemberNotificationPreference" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "discordUserId" TEXT NOT NULL,
    "optionalDms" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MemberNotificationPreference_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MemberNotificationPreference_guildId_discordUserId_key"
  ON "MemberNotificationPreference"("guildId", "discordUserId");
