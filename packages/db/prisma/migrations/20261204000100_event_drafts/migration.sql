-- P03: previewed events awaiting confirmation (natural-language create).

CREATE TABLE "EventDraft" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "actorDiscordId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "eventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventDraft_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EventDraft_expiresAt_idx" ON "EventDraft"("expiresAt");
