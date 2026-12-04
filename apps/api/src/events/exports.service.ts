import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { EXPORT_COLUMNS, EXPORT_KINDS, csvRow, type ExportKind } from "@artemis/domain";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service.js";

// Q06: staff CSV exports of signups, seating and attendance for one event, a
// series, or a date range. Built server-side from canonical rows, a batch of
// events at a time. Private seating preferences and attendance notes are
// never included. Every export is written to the audit log.

const MAX_RANGE_DAYS = 366;
const EVENT_BATCH = 25;
const MAX_ROWS = 50_000;

const exportQuerySchema = z
  .object({
    guildId: z.string().min(1),
    kind: z.enum(EXPORT_KINDS),
    actorDiscordId: z.string().regex(/^\d{5,25}$/),
    eventId: z.string().min(1).optional(),
    seriesId: z.string().min(1).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((q) => [q.eventId, q.seriesId, q.from && q.to].filter(Boolean).length === 1, {
    message: "Pick one: an event, a series, or a from/to date range.",
  })
  .refine((q) => !q.from || !q.to || (q.to > q.from && q.to.getTime() - q.from.getTime() <= MAX_RANGE_DAYS * 86_400_000), {
    message: `The date range must be forward and at most ${MAX_RANGE_DAYS} days.`,
  });

export type ExportResult = { filename: string; csv: string; rows: number; truncated: boolean };

@Injectable()
export class ExportsService {
  constructor(private readonly prisma: PrismaService) {}

  async export(raw: unknown): Promise<ExportResult> {
    const q = exportQuerySchema.parse(raw);
    const where = await this.scope(q);

    let csv = csvRow(EXPORT_COLUMNS[q.kind]);
    let rows = 0;
    let truncated = false;
    let cursor: string | undefined;

    for (;;) {
      const events = await this.prisma.client.event.findMany({
        where,
        orderBy: [{ startAt: "asc" }, { id: "asc" }],
        take: EVENT_BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true },
      });
      if (events.length === 0) break;
      cursor = events.at(-1)!.id;

      for (const { id } of events) {
        for (const line of await this.eventRows(q.kind, id)) {
          if (rows >= MAX_ROWS) {
            truncated = true;
            break;
          }
          csv += csvRow(line);
          rows++;
        }
        if (truncated) break;
      }
      if (truncated || events.length < EVENT_BATCH) break;
    }

    await this.prisma.client.auditLog.create({
      data: {
        guildId: q.guildId,
        eventId: q.eventId ?? null,
        actorDiscordId: q.actorDiscordId,
        action: "export.csv",
        afterValue: {
          kind: q.kind,
          eventId: q.eventId ?? null,
          seriesId: q.seriesId ?? null,
          from: q.from?.toISOString() ?? null,
          to: q.to?.toISOString() ?? null,
          rows,
          truncated,
        },
      },
    });

    const scope = q.eventId ? `event-${q.eventId}` : q.seriesId ? `series-${q.seriesId}` : `${day(q.from!)}-to-${day(q.to!)}`;
    return { filename: `artemis-${q.kind}-${scope}.csv`, csv, rows, truncated };
  }

  // Every scope is limited to the caller's guild; ids from another guild are
  // reported as not found.
  private async scope(q: z.infer<typeof exportQuerySchema>) {
    if (q.eventId) {
      const event = await this.prisma.client.event.findFirst({ where: { id: q.eventId, guildId: q.guildId }, select: { id: true } });
      if (!event) throw new NotFoundException("Event not found");
      return { id: q.eventId, guildId: q.guildId };
    }
    if (q.seriesId) {
      const series = await this.prisma.client.eventSeries.findFirst({
        where: { id: q.seriesId, guildId: q.guildId },
        select: { id: true },
      });
      if (!series) throw new NotFoundException("Series not found");
      return { seriesId: q.seriesId, guildId: q.guildId };
    }
    if (!q.from || !q.to) throw new BadRequestException("from and to are required");
    return { guildId: q.guildId, startAt: { gte: q.from, lt: q.to } };
  }

  private async eventRows(kind: ExportKind, eventId: string): Promise<unknown[][]> {
    const event = await this.prisma.client.event.findUniqueOrThrow({
      where: { id: eventId },
      select: {
        id: true,
        title: true,
        startAt: true,
        participants: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            displayName: true,
            discordUserId: true,
            participantType: true,
            signupRole: true,
            playerCategory: true,
            createdAt: true,
            partyOwner: { select: { displayName: true } },
            rsvp: { select: { status: true, signupRole: true } },
            assignments: {
              where: { status: { not: "REMOVED" } },
              orderBy: { updatedAt: "desc" },
              take: 1,
              select: {
                status: true,
                eventTable: {
                  select: { title: true, ambassadorProfile: { select: { displayName: true } } },
                },
              },
            },
            attendanceRecords: {
              take: 1,
              select: { status: true, confirmedByDiscordId: true, confirmedAt: true },
            },
          },
        },
      },
    });

    const base = (p: (typeof event.participants)[number]) => [
      event.id,
      event.title,
      event.startAt,
      p.displayName,
      p.discordUserId,
      p.participantType,
    ];

    switch (kind) {
      case "signups":
        return event.participants.map((p) => [
          ...base(p),
          p.partyOwner?.displayName ?? "",
          p.signupRole ?? p.rsvp?.signupRole ?? "",
          p.playerCategory,
          p.rsvp?.status ?? "WALK_IN",
          p.createdAt,
        ]);
      case "seating":
        return event.participants.map((p) => {
          const a = p.assignments[0];
          return [...base(p), a?.eventTable?.title ?? "", a?.eventTable?.ambassadorProfile?.displayName ?? "", a?.status ?? "NOT_SEATED"];
        });
      case "attendance":
        return event.participants.map((p) => {
          const r = p.attendanceRecords[0];
          return [...base(p), r?.status ?? "NOT_MARKED", r?.confirmedByDiscordId ?? "", r?.confirmedAt ?? ""];
        });
      default:
        return [];
    }
  }
}

function day(d: Date) {
  return d.toISOString().slice(0, 10);
}
