import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service.js";
import { MetricsService } from "../metrics/metrics.service.js";
import { eventPostView, type ButtonStyleName, type EventPostInput } from "@artemis/domain";

type DiscordEmbed = {
  title: string;
  description?: string;
  image?: { url: string };
  fields: Array<{ name: string; value: string; inline?: boolean }>;
  footer?: { text: string };
};

type DiscordComponent = {
  type: 1;
  components: Array<{
    type: 2;
    style: 1 | 2 | 3 | 4;
    label: string;
    custom_id: string;
  }>;
};

@Injectable()
export class DiscordEventPostService {
  private readonly logger = new Logger(DiscordEventPostService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  /**
   * Bring an already-posted event's message up to date after seats change
   * (tables, seating runs, locks, waitlist claims). Never posts an event that
   * isn't posted yet, and never fails the caller: a stale post is logged.
   */
  async refreshIfPosted(eventId: string, actorDiscordId = "system"): Promise<void> {
    const row = await this.prisma.client.event
      .findUnique({ where: { id: eventId }, select: { messageId: true } })
      .catch(() => null);
    if (!row?.messageId) return;
    await this.publishEventPost(eventId, actorDiscordId).catch((err) =>
      this.logger.warn({ err, eventId }, "Could not refresh event post"),
    );
  }

  async publishEventPost(eventId: string, actorDiscordId: string) {
    const token = process.env.DISCORD_TOKEN;
    if (!token) {
      throw new ServiceUnavailableException(
        "DISCORD_TOKEN is required to publish Discord event posts",
      );
    }

    const event = await this.prisma.client.event.findUnique({
      where: { id: eventId },
      include: {
        tables: true,
        participants: true,
        // K01: waitlisted signups are left out of the public counts.
        rsvps: { select: { id: true, status: true } },
        // People waitlisted by seating are waiting for a seat, not taking one.
        assignments: { select: { eventParticipantId: true, status: true } },
        eventType: true,
      },
    });
    if (!event) throw new NotFoundException("Event not found");

    // F04: serialize publication. Two concurrent publishes of an unposted event
    // would otherwise each POST a public message and orphan one of them.
    const now = new Date();
    const lease = await this.prisma.client.event.updateMany({
      where: {
        id: eventId,
        OR: [{ publishLockUntil: null }, { publishLockUntil: { lt: now } }],
      },
      data: { publishLockUntil: new Date(now.getTime() + PUBLISH_LEASE_MS) },
    });
    if (lease.count === 0) {
      throw new ConflictException("This event is already being published; try again in a moment");
    }

    try {
      return await this.publishUnderLease(event, eventId, actorDiscordId, token);
    } finally {
      await this.prisma.client.event
        .update({ where: { id: eventId }, data: { publishLockUntil: null } })
        .catch((err) => this.logger.warn({ err, eventId }, "Could not release publish lease"));
    }
  }

  private async publishUnderLease(
    event: EventPostInput & { guildId: string; channelId: string; messageId: string | null },
    eventId: string,
    actorDiscordId: string,
    token: string,
  ) {
    const payload = discordPostPayload(event);

    try {
      const existingMessageId = event.messageId;
      const response = existingMessageId
        ? await discordRequest(
            token,
            `/channels/${event.channelId}/messages/${existingMessageId}`,
            "PATCH",
            payload,
          ).catch((error) => {
            if (error instanceof DiscordApiError && error.status === 404)
              return null;
            throw error;
          })
        : null;

      const message =
        response ??
        (await discordRequest(
          token,
          `/channels/${event.channelId}/messages`,
          "POST",
          payload,
        ));

      const messageId = stringField(message, "id");
      if (!response) {
        // Log the remote ID before persisting so an orphaned post can be found
        // if the database write below fails.
        this.logger.log({ eventId, channelId: event.channelId, messageId }, "Created Discord event post");
      }
      await this.prisma.client.event.update({
        where: { id: eventId },
        data: {
          messageId,
          auditLogs: {
            create: {
              guildId: event.guildId,
              actorDiscordId,
              action:
                existingMessageId && response
                  ? "discord_post.updated"
                  : "discord_post.published",
              afterValue: { channelId: event.channelId, messageId },
            },
          },
        },
      });

      return { ok: true, channelId: event.channelId, messageId };
    } catch (error) {
      this.metrics.discordFailures.inc({ operation: "post_publish" });
      await this.prisma.client.auditLog.create({
        data: {
          guildId: event.guildId,
          eventId,
          actorDiscordId,
          action: "discord_post.failed",
          afterValue: {
            message: error instanceof Error ? error.message : String(error),
          },
        },
      });
      throw new BadGatewayException(
        error instanceof Error ? error.message : "Discord post failed",
      );
    }
  }
}

// Longer than one publish round trip; a crashed publisher's lease expires.
const PUBLISH_LEASE_MS = 30_000;

class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "DiscordApiError";
  }
}

async function discordRequest(
  token: string,
  path: string,
  method: "POST" | "PATCH",
  body: unknown,
) {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: {
      authorization: `Bot ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new DiscordApiError(
      response.status,
      `Discord API ${response.status}: ${text.slice(0, 500)}`,
    );
  }

  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function stringField(value: Record<string, unknown>, field: string) {
  const output = value[field];
  if (typeof output !== "string" || !output) {
    throw new DiscordApiError(502, `Discord response did not include ${field}`);
  }
  return output;
}

// P01: the post content comes from the shared domain view, so the API and the
// bot render the same embed and the same controls.
const BUTTON_STYLE: Record<ButtonStyleName, 1 | 2 | 3 | 4> = {
  primary: 1,
  secondary: 2,
  success: 3,
  danger: 4,
};

export function discordPostPayload(event: EventPostInput): {
  embeds: DiscordEmbed[];
  components: DiscordComponent[];
} {
  const view = eventPostView(event);
  const embed: DiscordEmbed = {
    title: view.embed.title,
    description: view.embed.description,
    fields: view.embed.fields,
    footer: { text: view.embed.footer },
  };
  if (view.embed.imageUrl) embed.image = { url: view.embed.imageUrl };
  return {
    embeds: [embed],
    components: view.rows.map((row) => ({
      type: 1 as const,
      components: row.map((b) => ({
        type: 2 as const,
        style: BUTTON_STYLE[b.style],
        label: b.label,
        custom_id: b.customId,
      })),
    })),
  };
}
