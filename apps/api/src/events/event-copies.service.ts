import { ConflictException, BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  copiedEligibilityRulesSchema,
  eventDuplicateSchema,
  eventFromTemplateSchema,
  eventTemplateSaveSchema,
  eventTemplateUpdateSchema,
  eventTypeOverridesSchema,
} from "@artemis/domain";
import { PrismaService } from "../prisma/prisma.service.js";
import { EventsService, type EventCopyExtras } from "./events.service.js";

// P05: duplicate an event, save it as a template, and create events from a
// template. Copies carry configuration only. They never carry people
// (signups, guests, hosts' tables, assignments, attendance), history (audit,
// deliveries), Discord ids (post, thread, role) or series membership, and they
// are created as drafts: nothing is posted, scheduled or provisioned until
// staff publish them.

// A request key whose work never finished (crash between steps) is released
// after this long so the action can be retried.
const STALE_REQUEST_MS = 10 * 60_000;

type EventTypeRow = {
  name: string;
  kind: string;
  attendeeLabel: string | null;
  hostLabel: string | null;
  groupLabel: string | null;
  requiresRsvp: boolean;
  allowsGuests: boolean;
  maxGuestsPerRsvp: number;
  requiresAmbassadors: boolean;
  requiresTableAssignment: boolean;
  usesPlayerCategories: boolean;
  createsTemporaryRoles: boolean;
  requiresAttendanceConfirmation: boolean;
  sendsFeedbackPrompts: boolean;
  usesWaitlist: boolean;
  allowsNameOnlyWalkIns: boolean;
};

type RuleRow = {
  signupRole: string;
  allowedDiscordRoleIds: string[];
  requiredDiscordRoleIds: string[];
  deniedDiscordRoleIds: string[];
  requiresApproval: boolean;
};

// The signup settings a copy keeps, as plain data. Ids and keys are dropped.
export function eventTypeSnapshot(t: EventTypeRow) {
  return {
    name: t.name,
    kind: t.kind,
    attendeeLabel: t.attendeeLabel,
    hostLabel: t.hostLabel,
    groupLabel: t.groupLabel,
    requiresRsvp: t.requiresRsvp,
    allowsGuests: t.allowsGuests,
    maxGuestsPerRsvp: t.maxGuestsPerRsvp,
    requiresAmbassadors: t.requiresAmbassadors,
    requiresTableAssignment: t.requiresTableAssignment,
    usesPlayerCategories: t.usesPlayerCategories,
    createsTemporaryRoles: t.createsTemporaryRoles,
    requiresAttendanceConfirmation: t.requiresAttendanceConfirmation,
    sendsFeedbackPrompts: t.sendsFeedbackPrompts,
    usesWaitlist: t.usesWaitlist,
    allowsNameOnlyWalkIns: t.allowsNameOnlyWalkIns,
  };
}

export function rulesSnapshot(rules: RuleRow[]) {
  return rules.map((r) => ({
    signupRole: r.signupRole,
    allowedDiscordRoleIds: [...r.allowedDiscordRoleIds],
    requiredDiscordRoleIds: [...r.requiredDiscordRoleIds],
    deniedDiscordRoleIds: [...r.deniedDiscordRoleIds],
    requiresApproval: r.requiresApproval,
  }));
}

@Injectable()
export class EventCopiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  async duplicate(sourceId: string, raw: unknown) {
    const input = eventDuplicateSchema.parse(raw);
    const source = await this.prisma.client.event.findUnique({
      where: { id: sourceId },
      include: { eventType: true, eligibilityRules: true },
    });
    if (!source) throw new NotFoundException("Event not found");

    const eventId = await this.once(source.guildId, input.requestId, "duplicate", async () => {
      const endAt = input.endAt ?? new Date(input.startAt.getTime() + (source.endAt.getTime() - source.startAt.getTime()));
      const event = await this.events.create(
        {
          guildId: source.guildId,
          channelId: source.channelId,
          title: input.title ?? source.title,
          description: source.description ?? undefined,
          imageUrl: source.imageUrl ?? undefined,
          gameSystem: source.gameSystem,
          capacity: source.capacity,
          eventType: eventTypeSnapshot(source.eventType),
          startAt: input.startAt,
          endAt,
          shortageAlertHoursBefore: source.shortageAlertHoursBefore,
          attendeeReminderOffsetsMinutes: source.attendeeReminderOffsetsMinutes,
          attendeeReminderText: source.attendeeReminderText,
          createdByDiscordId: input.actorDiscordId,
        },
        {
          draft: true,
          copy: {
            assignmentLockOffsetMinutes: source.assignmentLockOffsetMinutes,
            eligibilityRules: parseRules(rulesSnapshot(source.eligibilityRules)),
            auditAction: "event.duplicated",
            source: { eventId: source.id },
          },
        },
      );
      return event.id;
    });
    return this.prisma.client.event.findUniqueOrThrow({ where: { id: eventId }, include: { eventType: true } });
  }

  async saveTemplate(sourceId: string, raw: unknown) {
    const input = eventTemplateSaveSchema.parse(raw);
    const source = await this.prisma.client.event.findUnique({
      where: { id: sourceId },
      include: { eventType: true, eligibilityRules: true },
    });
    if (!source) throw new NotFoundException("Event not found");

    const templateId = await this.once(source.guildId, input.requestId, "save-template", async () => {
      try {
        const template = await this.prisma.client.eventTemplate.create({
          data: {
            guildId: source.guildId,
            name: input.name,
            title: source.title,
            description: source.description,
            imageUrl: source.imageUrl,
            gameSystem: source.gameSystem,
            channelId: source.channelId,
            durationMinutes: Math.max(15, Math.round((source.endAt.getTime() - source.startAt.getTime()) / 60_000)),
            capacity: source.capacity,
            shortageAlertHoursBefore: source.shortageAlertHoursBefore,
            assignmentLockOffsetMinutes: source.assignmentLockOffsetMinutes,
            attendeeReminderOffsetsMinutes: source.attendeeReminderOffsetsMinutes,
            attendeeReminderText: source.attendeeReminderText,
            eventType: eventTypeSnapshot(source.eventType),
            eligibilityRules: rulesSnapshot(source.eligibilityRules),
            createdByDiscordId: input.actorDiscordId,
          },
        });
        return template.id;
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictException("A template with that name already exists.");
        throw err;
      }
    });
    return this.prisma.client.eventTemplate.findUniqueOrThrow({ where: { id: templateId } });
  }

  listTemplates(guildId: string) {
    if (!guildId) throw new BadRequestException("guildId is required");
    return this.prisma.client.eventTemplate.findMany({ where: { guildId }, orderBy: { name: "asc" } });
  }

  async getTemplate(id: string) {
    const template = await this.prisma.client.eventTemplate.findUnique({ where: { id } });
    if (!template) throw new NotFoundException("Template not found");
    return template;
  }

  async updateTemplate(id: string, raw: unknown) {
    const input = eventTemplateUpdateSchema.parse(raw);
    await this.getTemplate(id);
    try {
      return await this.prisma.client.eventTemplate.update({ where: { id }, data: input });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("A template with that name already exists.");
      throw err;
    }
  }

  async deleteTemplate(id: string) {
    await this.getTemplate(id);
    await this.prisma.client.eventTemplate.delete({ where: { id } });
    return { deleted: true };
  }

  async createFromTemplate(templateId: string, raw: unknown) {
    const input = eventFromTemplateSchema.parse(raw);
    const template = await this.getTemplate(templateId);
    const channelId = input.channelId ?? template.channelId;
    if (!channelId) throw new BadRequestException("Pick a channel for this event.");

    // Parsing again keeps a template saved by an older version within today's rules.
    const eventType = eventTypeOverridesSchema.parse(template.eventType);
    const rules = parseRules(template.eligibilityRules);

    const eventId = await this.once(template.guildId, input.requestId, "use-template", async () => {
      const endAt = input.endAt ?? new Date(input.startAt.getTime() + template.durationMinutes * 60_000);
      const event = await this.events.create(
        {
          guildId: template.guildId,
          channelId,
          title: input.title ?? template.title,
          description: template.description ?? undefined,
          imageUrl: template.imageUrl ?? undefined,
          gameSystem: template.gameSystem,
          capacity: template.capacity,
          eventType,
          startAt: input.startAt,
          endAt,
          shortageAlertHoursBefore: template.shortageAlertHoursBefore,
          attendeeReminderOffsetsMinutes: template.attendeeReminderOffsetsMinutes,
          attendeeReminderText: template.attendeeReminderText,
          createdByDiscordId: input.actorDiscordId,
        },
        {
          draft: true,
          copy: {
            assignmentLockOffsetMinutes: template.assignmentLockOffsetMinutes,
            eligibilityRules: rules,
            auditAction: "event.created_from_template",
            source: { templateId: template.id },
          },
        },
      );
      return event.id;
    });
    return this.prisma.client.event.findUniqueOrThrow({ where: { id: eventId }, include: { eventType: true } });
  }

  // Runs `work` once per (guild, requestId). A retry returns the first result;
  // a key reused for a different action is refused.
  private async once(guildId: string, requestId: string, action: string, work: () => Promise<string>) {
    const key = { guildId_requestId: { guildId, requestId } };
    try {
      await this.prisma.client.eventCopyRequest.create({ data: { guildId, requestId, action } });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const prior = await this.prisma.client.eventCopyRequest.findUnique({ where: key });
      if (!prior) throw new ConflictException("Try that again.");
      if (prior.action !== action) throw new ConflictException("That request key was already used for something else.");
      if (prior.resultId) return prior.resultId;
      if (Date.now() - prior.createdAt.getTime() < STALE_REQUEST_MS) {
        throw new ConflictException("That request is still being handled.");
      }
      // Abandoned: take it over.
      await this.prisma.client.eventCopyRequest.update({ where: key, data: { createdAt: new Date() } });
    }

    let resultId: string;
    try {
      resultId = await work();
    } catch (err) {
      // Release the key so the action can be retried.
      await this.prisma.client.eventCopyRequest.delete({ where: key }).catch(() => undefined);
      throw err;
    }
    await this.prisma.client.eventCopyRequest.update({ where: key, data: { resultId } });
    return resultId;
  }
}

function parseRules(value: unknown): NonNullable<EventCopyExtras["eligibilityRules"]> {
  return copiedEligibilityRulesSchema.parse(value ?? []);
}

function isUniqueViolation(err: unknown) {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002";
}
