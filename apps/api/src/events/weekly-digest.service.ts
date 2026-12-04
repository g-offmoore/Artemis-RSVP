import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { computeDeliveryBackoffMs, digestWeekWindow, sanitizeDeliveryError, weeklyDigestMessage } from "@artemis/domain";
import { z } from "zod";
import { MetricsService } from "../metrics/metrics.service.js";
import { PrismaService } from "../prisma/prisma.service.js";

// P07: keeps one pinned "this week" message per configured channel current.
//
// The worker calls tick() every minute. Each due digest is re-rendered from
// the database and edited only when the content changed, and not more than
// once per EDIT_DEBOUNCE_MS, so a burst of signups becomes one edit. Every
// REPAIR_MS it is edited even if nothing changed, which finds a deleted
// message (it is reposted) and retries a missing pin. Failures, including
// 429s, are stored on the row for the staff view and retried with backoff.

const EDIT_DEBOUNCE_MS = 2 * 60_000;
const REPAIR_MS = 60 * 60_000;
const CLAIM_MS = 2 * 60_000;
const DIGESTS_PER_TICK = 20;
const MAX_DIGESTS_PER_GUILD = 3;

const digestCreateSchema = z.object({
  guildId: z.string().min(1),
  channelId: z.string().regex(/^\d{17,20}$/),
  actorDiscordId: z.string().regex(/^\d{5,25}$/),
});

type DigestRow = {
  id: string;
  guildId: string;
  channelId: string;
  messageId: string | null;
  pinned: boolean;
  contentHash: string | null;
  lastEditedAt: Date | null;
  lastCheckedAt: Date | null;
  attempts: number;
};

export type RefreshOutcome = "EDITED" | "POSTED" | "UNCHANGED" | "DEBOUNCED" | "RETRY" | "SKIPPED";

class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | null,
    readonly retryAfterMs: number | null,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class WeeklyDigestService {
  private readonly logger = new Logger(WeeklyDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  list(guildId: string) {
    if (!guildId) throw new BadRequestException("guildId is required");
    return this.prisma.client.weeklyDigest.findMany({ where: { guildId }, orderBy: { createdAt: "asc" } });
  }

  async create(raw: unknown) {
    const input = digestCreateSchema.parse(raw);
    const count = await this.prisma.client.weeklyDigest.count({ where: { guildId: input.guildId } });
    if (count >= MAX_DIGESTS_PER_GUILD) {
      throw new ConflictException(`A server can have up to ${MAX_DIGESTS_PER_GUILD} weekly digests.`);
    }
    let digest;
    try {
      digest = await this.prisma.client.weeklyDigest.create({
        data: { guildId: input.guildId, channelId: input.channelId, createdByDiscordId: input.actorDiscordId },
      });
    } catch (err) {
      if ((err as { code?: string }).code === "P2002") {
        throw new ConflictException("That channel already has a weekly digest.");
      }
      throw err;
    }
    await this.refresh(digest.id, { force: true });
    return this.prisma.client.weeklyDigest.findUniqueOrThrow({ where: { id: digest.id } });
  }

  /** Staff "update now": ignores the debounce and the retry wait. */
  async refreshNow(id: string) {
    await this.get(id);
    await this.prisma.client.weeklyDigest.update({ where: { id }, data: { nextAttemptAt: null } });
    await this.refresh(id, { force: true });
    return this.get(id);
  }

  async remove(id: string) {
    const digest = await this.get(id);
    const token = process.env.DISCORD_TOKEN;
    if (token && digest.messageId) {
      // Best effort: an already-deleted message is fine.
      await discord(token, `/channels/${digest.channelId}/messages/${digest.messageId}`, "DELETE").catch((err) => {
        if (!(err instanceof DiscordError && err.status === 404)) {
          this.logger.warn({ err, digestId: id }, "Could not delete weekly digest message");
        }
      });
    }
    await this.prisma.client.weeklyDigest.delete({ where: { id } });
    return { deleted: true };
  }

  async get(id: string) {
    const digest = await this.prisma.client.weeklyDigest.findUnique({ where: { id } });
    if (!digest) throw new NotFoundException("Weekly digest not found");
    return digest;
  }

  /** Worker: refresh digests that are due. */
  async tick(now = new Date()): Promise<{ edited: number; failed: number }> {
    if (!process.env.DISCORD_TOKEN) return { edited: 0, failed: 0 };
    const due = await this.prisma.client.weeklyDigest.findMany({
      where: { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      orderBy: { updatedAt: "asc" },
      take: DIGESTS_PER_TICK,
      select: { id: true },
    });
    let edited = 0;
    let failed = 0;
    for (const { id } of due) {
      const outcome = await this.refresh(id, { now });
      if (outcome === "EDITED" || outcome === "POSTED") edited++;
      else if (outcome === "RETRY") failed++;
    }
    return { edited, failed };
  }

  async refresh(id: string, options: { force?: boolean; now?: Date } = {}): Promise<RefreshOutcome> {
    const token = process.env.DISCORD_TOKEN;
    if (!token) return "SKIPPED";
    const now = options.now ?? new Date();

    // Claim, so two runners never edit the same digest at once.
    const claim = await this.prisma.client.weeklyDigest.updateMany({
      where: { id, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
    });
    if (claim.count === 0) return "SKIPPED";
    const digest = await this.prisma.client.weeklyDigest.findUniqueOrThrow({ where: { id } });

    try {
      const message = await this.render(digest, now);
      const hash = createHash("sha256").update(JSON.stringify(message)).digest("hex");
      const changed = hash !== digest.contentHash;
      const repairDue = !digest.lastCheckedAt || now.getTime() - digest.lastCheckedAt.getTime() >= REPAIR_MS;

      // A missing pin is retried with the hourly repair, not every tick.
      if (digest.messageId && !changed && !repairDue) return this.release(id, "UNCHANGED");
      if (
        digest.messageId &&
        changed &&
        !repairDue &&
        !options.force &&
        digest.lastEditedAt &&
        now.getTime() - digest.lastEditedAt.getTime() < EDIT_DEBOUNCE_MS
      ) {
        // Coalesce: try again when the debounce window ends.
        await this.prisma.client.weeklyDigest.update({
          where: { id },
          data: { nextAttemptAt: new Date(digest.lastEditedAt.getTime() + EDIT_DEBOUNCE_MS) },
        });
        return "DEBOUNCED";
      }

      let messageId = digest.messageId;
      let outcome: RefreshOutcome = "EDITED";
      if (messageId) {
        try {
          await discord(token, `/channels/${digest.channelId}/messages/${messageId}`, "PATCH", message);
        } catch (err) {
          // Deleted by someone: post a new one.
          if (!(err instanceof DiscordError && err.status === 404)) throw err;
          messageId = null;
        }
      }
      if (!messageId) {
        const posted = await discord(token, `/channels/${digest.channelId}/messages`, "POST", message);
        messageId = String(posted.id);
        outcome = "POSTED";
      }

      // Pinning is best effort: the digest still works unpinned, and the
      // hourly repair tries again once the bot can pin.
      let pinned = digest.pinned && messageId === digest.messageId;
      let pinError: string | null = null;
      if (!pinned) {
        try {
          await discord(token, `/channels/${digest.channelId}/pins/${messageId}`, "PUT");
          pinned = true;
        } catch (err) {
          pinError = `Posted, but couldn't pin it: ${errorText(err)}`;
          this.metrics.discordFailures.inc({ operation: "digest_pin" });
        }
      }

      await this.prisma.client.weeklyDigest.update({
        where: { id },
        data: {
          messageId,
          pinned,
          contentHash: hash,
          lastEditedAt: now,
          lastCheckedAt: now,
          attempts: 0,
          lastError: pinError,
          nextAttemptAt: null,
        },
      });
      return outcome;
    } catch (err) {
      this.metrics.discordFailures.inc({ operation: "digest_edit" });
      const attempts = digest.attempts + 1;
      const delay =
        err instanceof DiscordError && err.retryAfterMs != null ? err.retryAfterMs : computeDeliveryBackoffMs(attempts);
      const lastError = errorText(err);
      await this.prisma.client.weeklyDigest.update({
        where: { id },
        data: { attempts, lastError, nextAttemptAt: new Date(now.getTime() + Math.min(delay, REPAIR_MS)) },
      });
      this.logger.warn({ digestId: id, attempts }, `Weekly digest update failed: ${lastError}`);
      return "RETRY";
    }
  }

  private async release(id: string, outcome: RefreshOutcome) {
    await this.prisma.client.weeklyDigest.update({ where: { id }, data: { nextAttemptAt: null } });
    return outcome;
  }

  private async render(digest: DigestRow, now: Date) {
    const settings = await this.prisma.client.guildSettings.findUnique({
      where: { guildId: digest.guildId },
      select: { defaultTimezone: true },
    });
    const timeZone = settings?.defaultTimezone ?? "America/New_York";
    const window = digestWeekWindow(now, timeZone);
    const events = await this.prisma.client.event.findMany({
      where: {
        guildId: digest.guildId,
        messageId: { not: null },
        status: { not: "DRAFT" },
        startAt: { gte: window.start, lt: window.end },
      },
      include: {
        tables: { select: { status: true, softCap: true, hardCap: true } },
        participants: { select: { participantType: true, assignmentEligible: true, rsvpId: true } },
        rsvps: { select: { id: true, status: true } },
        eventType: true,
      },
      orderBy: { startAt: "asc" },
      take: 200,
    });
    return weeklyDigestMessage({ events, window, timeZone });
  }
}

function errorText(err: unknown) {
  return sanitizeDeliveryError(err instanceof Error ? err.message : String(err));
}

async function discord(
  token: string,
  path: string,
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  body?: unknown,
): Promise<Record<string, unknown>> {
  const response = await fetch(`https://discord.com/api/v10${path}`, {
    method,
    headers: {
      authorization: `Bot ${token}`,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    let code: number | null = null;
    let retryAfterMs: number | null = null;
    try {
      const parsed = JSON.parse(text) as { code?: number; retry_after?: number };
      code = typeof parsed.code === "number" ? parsed.code : null;
      if (typeof parsed.retry_after === "number") retryAfterMs = Math.ceil(parsed.retry_after * 1000);
    } catch {
      // Not JSON.
    }
    throw new DiscordError(response.status, code, retryAfterMs, `Discord API ${response.status} (${path}): ${text.slice(0, 300)}`);
  }
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}
