import { randomBytes } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { eventCreateSchema } from "@artemis/domain";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service.js";
import { EventsService } from "./events.service.js";

// How long a preview can be confirmed.
export const EVENT_DRAFT_TTL_MS = 15 * 60_000;

const draftCreateSchema = z.object({
  actorDiscordId: z.string().regex(/^\d{5,25}$/),
  event: eventCreateSchema,
});

export type ConfirmResult = { eventId: string; alreadyConfirmed: boolean };

// P03: natural-language event creation is preview first. A draft holds the
// exact create payload; confirming re-checks who is confirming, that the
// preview is still valid, and creates the event once.
@Injectable()
export class EventDraftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  async create(raw: unknown, requestGuildId?: string) {
    const input = draftCreateSchema.parse(raw);
    // The guild guard checks top-level fields; the guild here is nested.
    if (input.event.guildId !== requestGuildId) {
      throw new ForbiddenException("Event guild does not match x-artemis-guild-id header");
    }
    if (input.event.createdByDiscordId !== input.actorDiscordId) {
      throw new ForbiddenException("A preview can only be made for yourself.");
    }
    assertFutureStart(input.event.startAt);

    const now = new Date();
    // Drafts are short-lived; drop old ones opportunistically.
    await this.prisma.client.eventDraft.deleteMany({
      where: { expiresAt: { lt: new Date(now.getTime() - 24 * 60 * 60_000) } },
    });

    const draft = await this.prisma.client.eventDraft.create({
      data: {
        id: randomBytes(24).toString("base64url"),
        guildId: input.event.guildId,
        actorDiscordId: input.actorDiscordId,
        // Stored as submitted and parsed again on confirm.
        payload: (raw as { event: unknown }).event as object,
        expiresAt: new Date(now.getTime() + EVENT_DRAFT_TTL_MS),
      },
    });
    return { id: draft.id, expiresAt: draft.expiresAt };
  }

  async confirm(id: string, actorDiscordId: string): Promise<ConfirmResult> {
    const draft = await this.load(id, actorDiscordId);
    // Confirming twice (double click, retried request) returns the same event.
    if (draft.eventId) return { eventId: draft.eventId, alreadyConfirmed: true };

    const now = new Date();
    if (draft.expiresAt <= now) throw new GoneException("This preview expired. Run /event create again.");

    // Claim the draft so two confirms cannot both create an event.
    const claimed = await this.prisma.client.eventDraft.updateMany({
      where: { id, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
    if (claimed.count === 0) {
      const current = await this.prisma.client.eventDraft.findUnique({ where: { id } });
      if (current?.eventId) return { eventId: current.eventId, alreadyConfirmed: true };
      throw new ConflictException("This preview is already being confirmed.");
    }

    const parsed = eventCreateSchema.safeParse(draft.payload);
    if (!parsed.success) throw new BadRequestException("This preview is no longer valid. Run /event create again.");
    assertFutureStart(parsed.data.startAt);

    let eventId: string;
    try {
      const event = await this.events.create(draft.payload);
      eventId = event.id;
    } catch (error) {
      // Nothing was created: let the creator try again.
      await this.prisma.client.eventDraft.update({ where: { id }, data: { consumedAt: null } });
      throw error;
    }
    await this.prisma.client.eventDraft.update({ where: { id }, data: { eventId } });
    return { eventId, alreadyConfirmed: false };
  }

  async discard(id: string, actorDiscordId: string) {
    const draft = await this.load(id, actorDiscordId);
    if (draft.eventId) return { discarded: false, eventId: draft.eventId };
    await this.prisma.client.eventDraft.deleteMany({ where: { id, consumedAt: null } });
    return { discarded: true };
  }

  private async load(id: string, actorDiscordId: string) {
    const draft = await this.prisma.client.eventDraft.findUnique({ where: { id } });
    if (!draft) throw new NotFoundException("This preview no longer exists. Run /event create again.");
    if (draft.actorDiscordId !== actorDiscordId) {
      throw new ForbiddenException("Only the person who made this preview can confirm it.");
    }
    return draft;
  }
}

function assertFutureStart(startAt: Date) {
  if (startAt.getTime() <= Date.now()) {
    throw new BadRequestException("That start time has already passed.");
  }
}
