-- K01: event kinds, wording labels, and event capacity.

CREATE TYPE "EventKind" AS ENUM ('TTRPG', 'GAME_NIGHT', 'TOURNAMENT', 'CLASS', 'RSVP');

ALTER TABLE "EventType"
    ADD COLUMN "kind" "EventKind" NOT NULL DEFAULT 'TTRPG',
    ADD COLUMN "attendeeLabel" TEXT,
    ADD COLUMN "hostLabel" TEXT,
    ADD COLUMN "groupLabel" TEXT;

ALTER TABLE "Event" ADD COLUMN "capacity" INTEGER;
ALTER TABLE "EventSeries" ADD COLUMN "defaultCapacity" INTEGER;

-- Every existing row becomes a TTRPG event (the column default). The TTRPG
-- preset says Player/GM, and DM for D&D. Before K01 the words came from the
-- game name: Daggerheart said "Attendees", and any other game said
-- "Attendees" and "Ambassadors". Keep those words on existing rows so live
-- events read the same after deploy.
-- The game an event type is shown with: its event's game first, then its
-- series' default, then its own default.
WITH candidates AS (
    SELECT "eventTypeId" AS id, "gameSystem" AS g, 1 AS priority FROM "Event"
    UNION ALL
    SELECT "eventTypeId", "defaultGameSystem", 2 FROM "EventSeries"
    UNION ALL
    SELECT "id", "defaultGameSystem", 3 FROM "EventType"
),
game AS (
    SELECT DISTINCT ON (id) id, g FROM candidates ORDER BY id, priority
)
UPDATE "EventType" t
SET "attendeeLabel" = 'Attendee',
    "hostLabel" = CASE WHEN lower(trim(game.g)) = 'daggerheart' THEN NULL ELSE 'Ambassador' END
FROM game
WHERE game.id = t."id"
  AND NOT (lower(trim(game.g)) IN ('d&d', 'dnd') OR lower(game.g) LIKE '%dungeons%');
