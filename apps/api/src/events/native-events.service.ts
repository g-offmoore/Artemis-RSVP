import { createHash } from "node:crypto";
import { Injectable, Logger } from "@nestjs/common";
import {
  NATIVE_EVENT_HORIZON_DAYS,
  NATIVE_STATUS,
  computeDeliveryBackoffMs,
  nativeEventDesired,
  sanitizeDeliveryError,
  type NativeEventDesired,
} from "@artemis/domain";
import { MetricsService } from "../metrics/metrics.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { DiscordError, discord } from "./discord-rest.js";

// Q04: mirror published events as Discord scheduled events (External type,
// server-only), when the server turns it on. Each minute the worker compares
// what the Discord event should be with what Artemis last applied and only
// calls Discord when they differ. Artemis stays authoritative: nothing is
// read back from Discord, and "Interested" there is not a signup.

const PER_TICK = 5;
const CANDIDATES = 200;
const CLAIM_MS = 2 * 60_000;
const MAX_BACKOFF_MS = 60 * 60_000;
const CREATE_LEAD_MS = 60_000;
const MISSING_PERMISSIONS = 50013;
const MISSING_ACCESS = 50001;
const UNKNOWN_SCHEDULED_EVENT = 10070;

export type NativeSyncOutcome = "SYNCED" | "UNCHANGED" | "WAITING" | "SKIPPED" | "RETRY";

type Source = {
  id: string;
  guildId: string;
  channelId: string;
  messageId: string | null;
  title: string;
  description: string | null;
  status: string;
  startAt: Date;
  endAt: Date;
  nativeEventMirror: {
    remoteId: string | null;
    remoteStatus: string | null;
    syncedHash: string | null;
    attempts: number;
    nextAttemptAt: Date | null;
  } | null;
};

const LIVE = new Set(["SCHEDULED", "ACTIVE"]);

@Injectable()
export class NativeEventsService {
  private readonly logger = new Logger(NativeEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
  ) {}

  /** Worker: bring a few out-of-date Discord events in line. */
  async tick(now = new Date()): Promise<{ synced: number; failed: number }> {
    if (!process.env.DISCORD_TOKEN) return { synced: 0, failed: 0 };
    const guilds = await this.prisma.client.guildSettings.findMany({
      where: { nativeEventsEnabled: true },
      select: { guildId: true },
    });
    if (guilds.length === 0) return { synced: 0, failed: 0 };

    const events: Source[] = await this.prisma.client.event.findMany({
      where: {
        guildId: { in: guilds.map((g) => g.guildId) },
        status: { not: "DRAFT" },
        OR: [
          {
            messageId: { not: null },
            endAt: { gt: new Date(now.getTime() - 86_400_000) },
            startAt: { lt: new Date(now.getTime() + NATIVE_EVENT_HORIZON_DAYS * 86_400_000) },
          },
          { nativeEventMirror: { remoteStatus: { in: [...LIVE] } } },
        ],
      },
      orderBy: { startAt: "asc" },
      take: CANDIDATES,
      select: {
        id: true,
        guildId: true,
        channelId: true,
        messageId: true,
        title: true,
        description: true,
        status: true,
        startAt: true,
        endAt: true,
        nativeEventMirror: {
          select: { remoteId: true, remoteStatus: true, syncedHash: true, attempts: true, nextAttemptAt: true },
        },
      },
    });

    let synced = 0;
    let failed = 0;
    let acted = 0;
    for (const event of events) {
      if (acted >= PER_TICK) break;
      if (!needsSync(event, now)) continue;
      const outcome = await this.sync(event, now);
      if (outcome !== "WAITING" && outcome !== "UNCHANGED") acted++;
      if (outcome === "SYNCED") synced++;
      else if (outcome === "RETRY") failed++;
    }
    return { synced, failed };
  }

  async sync(event: Source, now = new Date()): Promise<NativeSyncOutcome> {
    const token = process.env.DISCORD_TOKEN;
    if (!token) return "SKIPPED";
    const desired = nativeEventDesired(event, now);
    const hash = desiredHash(desired);
    const mirror = event.nativeEventMirror;
    if (mirror?.syncedHash === hash) return "UNCHANGED";

    const live = Boolean(mirror?.remoteId && mirror.remoteStatus && LIVE.has(mirror.remoteStatus));
    // Nothing exists in Discord and nothing should be created yet.
    if (!live && (desired.state !== "SCHEDULED" || !desired.mayCreate || event.startAt.getTime() - now.getTime() < CREATE_LEAD_MS)) {
      return "WAITING";
    }

    // Claim the row so two workers never create two Discord events.
    await this.prisma.client.nativeEventMirror.upsert({
      where: { eventId: event.id },
      update: {},
      create: { eventId: event.id, guildId: event.guildId },
    });
    const claimed = await this.prisma.client.nativeEventMirror.updateMany({
      where: { eventId: event.id, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
      data: { nextAttemptAt: new Date(now.getTime() + CLAIM_MS) },
    });
    if (claimed.count === 0) return "SKIPPED";

    const base = `/guilds/${event.guildId}/scheduled-events`;
    let remoteId = live ? mirror!.remoteId : null;
    let remoteStatus = live ? mirror!.remoteStatus : (mirror?.remoteStatus ?? null);

    try {
      switch (desired.state) {
        case "SCHEDULED": {
          if (remoteId && remoteStatus === "SCHEDULED") {
            try {
              await discord(token, `${base}/${remoteId}`, "PATCH", desired.payload);
            } catch (err) {
              if (!isGone(err)) throw err;
              remoteId = null; // Deleted in Discord: make a new one below.
            }
          }
          if (!remoteId) {
            remoteId = await this.create(token, base, desired.payload);
            remoteStatus = "SCHEDULED";
          }
          // An ACTIVE Discord event cannot go back to scheduled; leave it.
          break;
        }
        case "ACTIVE":
          if (remoteId && remoteStatus === "SCHEDULED") {
            remoteStatus = await this.setStatus(token, `${base}/${remoteId}`, "ACTIVE", "ACTIVE");
          }
          break;
        case "COMPLETED":
          if (remoteId && remoteStatus === "SCHEDULED") {
            remoteStatus = await this.setStatus(token, `${base}/${remoteId}`, "ACTIVE", "COMPLETED");
          }
          if (remoteId && remoteStatus === "ACTIVE") {
            remoteStatus = await this.setStatus(token, `${base}/${remoteId}`, "COMPLETED", "COMPLETED");
          }
          break;
        case "CANCELED":
          if (remoteId && remoteStatus === "SCHEDULED") {
            remoteStatus = await this.setStatus(token, `${base}/${remoteId}`, "CANCELED", "CANCELED");
          } else if (remoteId && remoteStatus === "ACTIVE") {
            // A started Discord event cannot be cancelled, only removed.
            await discord(token, `${base}/${remoteId}`, "DELETE").catch((err) => {
              if (!isGone(err)) throw err;
            });
            remoteStatus = "DELETED";
          }
          break;
        case "NONE":
          break;
      }

      await this.prisma.client.nativeEventMirror.update({
        where: { eventId: event.id },
        data: {
          remoteId,
          remoteStatus,
          syncedHash: hash,
          lastSyncedAt: now,
          attempts: 0,
          nextAttemptAt: null,
          lastError: null,
        },
      });
      return "SYNCED";
    } catch (err) {
      this.metrics.discordFailures.inc({ operation: "native_event_sync" });
      const attempts = (mirror?.attempts ?? 0) + 1;
      const retryAfterMs = err instanceof DiscordError ? err.retryAfterMs : null;
      const waitMs = retryAfterMs ?? Math.min(computeDeliveryBackoffMs(attempts), MAX_BACKOFF_MS);
      const lastError = describe(err);
      await this.prisma.client.nativeEventMirror.update({
        where: { eventId: event.id },
        data: {
          // Keep anything created before the failure so a retry edits it.
          remoteId,
          remoteStatus,
          attempts,
          lastError,
          nextAttemptAt: new Date(now.getTime() + waitMs),
        },
      });
      this.logger.warn(`Discord event sync failed for ${event.id} (try ${attempts}): ${lastError}`);
      return "RETRY";
    }
  }

  // Before creating, adopt a Discord event this mirror already made (a crash
  // after the create but before saving its id would otherwise duplicate it).
  private async create(token: string, base: string, payload: { entity_metadata: { location: string } }) {
    const existing = (await discord(token, base, "GET")) as unknown;
    if (Array.isArray(existing)) {
      const match = existing.find(
        (e: { id?: string; status?: number; entity_metadata?: { location?: string } }) =>
          e.entity_metadata?.location === payload.entity_metadata.location &&
          (e.status === NATIVE_STATUS.SCHEDULED || e.status === NATIVE_STATUS.ACTIVE),
      ) as { id: string } | undefined;
      if (match) {
        await discord(token, `${base}/${match.id}`, "PATCH", payload);
        return match.id;
      }
    }
    const created = await discord(token, base, "POST", payload);
    return String(created.id);
  }

  // Status changes that Discord refuses because the event is gone or already
  // moved on (it can end external events itself) count as done.
  private async setStatus(
    token: string,
    path: string,
    status: "ACTIVE" | "COMPLETED" | "CANCELED",
    doneAs: string,
  ): Promise<string> {
    try {
      await discord(token, path, "PATCH", { status: NATIVE_STATUS[status] });
      return status;
    } catch (err) {
      if (isGone(err)) return "DELETED";
      if (err instanceof DiscordError && err.status === 400) return doneAs;
      throw err;
    }
  }
}

function needsSync(event: Source, now: Date): boolean {
  const m = event.nativeEventMirror;
  if (m?.nextAttemptAt && m.nextAttemptAt > now) return false;
  return m?.syncedHash !== desiredHash(nativeEventDesired(event, now));
}

function desiredHash(desired: NativeEventDesired): string {
  const { state } = desired;
  const payload = desired.state === "SCHEDULED" ? desired.payload : null;
  return createHash("sha256").update(JSON.stringify({ state, payload })).digest("hex");
}

function isGone(err: unknown) {
  return err instanceof DiscordError && (err.status === 404 || err.code === UNKNOWN_SCHEDULED_EVENT);
}

function describe(err: unknown): string {
  if (err instanceof DiscordError && (err.code === MISSING_PERMISSIONS || err.code === MISSING_ACCESS || err.status === 403)) {
    return "Artemis is missing the Create Events (or Manage Events) permission in this server.";
  }
  return sanitizeDeliveryError(err instanceof Error ? err.message : String(err));
}
