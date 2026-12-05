"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  EventDateTimeInputError,
  describeEventTime,
  parseEventDateTimeParts,
  parseNaturalEventTime,
} from "@artemis/domain";
import type { EventKind } from "@artemis/domain/event-kinds";
import { artemisApi } from "../src/lib/artemis-api";
import { canEditSettings, requireSession } from "../src/lib/auth";

export type ActionState = {
  ok: boolean;
  message: string;
};

const emptyState: ActionState = { ok: false, message: "" };

// ─── Discord sync repair (F04, staff) ─────────────────────────────────────

export async function retryEventThreadAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  try {
    const result = await artemisApi<{ ok: boolean; discordThreadId?: string; error?: string }>(
      `/api/v1/events/${eventId}/thread/retry`,
      { method: "POST", guildId: session.activeGuildId },
    );
    revalidatePath(`/events/${eventId}`);
    return result.ok
      ? { ok: true, message: "Event thread is ready. Members are being added." }
      : { ok: false, message: result.error ?? "Thread creation failed." };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function repairMembershipsAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  try {
    const result = await artemisApi<{ queued: number }>(
      `/api/v1/events/${eventId}/discord/memberships/repair`,
      { method: "POST", guildId: session.activeGuildId },
    );
    revalidatePath(`/events/${eventId}`);
    return {
      ok: true,
      message: `Re-checking access for ${result.queued} member(s). Changes apply within a minute.`,
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function retryMessageJobAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  const jobId = valueOf(formData, "jobId");
  try {
    const result = await artemisApi<{ ok: boolean }>(
      `/api/v1/events/${eventId}/message-jobs/${jobId}/retry`,
      { method: "POST", guildId: session.activeGuildId },
    );
    revalidatePath(`/events/${eventId}`);
    revalidatePath("/discord-sync");
    return result.ok
      ? { ok: true, message: "Queued to send again within a minute." }
      : { ok: false, message: "That message is no longer in a failed state." };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

const defaultEventTimeZone =
  process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York";

export async function createEventAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();

  // Accept an explicit guildId from the form (new guild picker) but validate it
  // server-side — never trust the client to assert which guilds the user may write to.
  const submittedGuildId = valueOf(formData, "guildId");
  const guildId = resolveAuthorizedGuildId(session, submittedGuildId);
  if (!guildId) return { ok: false, message: "Not authorized for that guild." };

  const channelId =
    valueOf(formData, "channelId") || process.env.DISCORD_EVENT_CHANNEL_ID;
  let eventId = "";

  if (!channelId)
    return {
      ok: false,
      message: "Select a channel or set DISCORD_EVENT_CHANNEL_ID.",
    };

  try {
    const timeZone =
      valueOf(formData, "timezone") || defaultEventTimeZone;
    const startAt = parseEventDateTimeParts(
      valueOf(formData, "date"),
      valueOf(formData, "startTime"),
      timeZone,
    );
    let endAt = parseEventDateTimeParts(
      valueOf(formData, "date"),
      valueOf(formData, "endTime"),
      timeZone,
    );
    if (endAt <= startAt)
      endAt = new Date(endAt.getTime() + 24 * 60 * 60 * 1000);

    const event = await artemisApi<{ id: string }>("/api/v1/events", {
      method: "POST",
      guildId,
      body: {
        guildId,
        channelId,
        title: valueOf(formData, "title"),
        description: optionalValueOf(formData, "description"),
        imageUrl: optionalValueOf(formData, "imageUrl"),
        gameSystem: optionalValueOf(formData, "gameSystem"),
        capacity: capacityOf(formData, "capacity") ?? undefined,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        createdByDiscordId: session.discordUserId,
        eventType: buildEventTypeOverrides(formData),
      },
    });
    eventId = event.id;
    await artemisApi(`/api/v1/events/${event.id}/publish`, {
      method: "POST",
      guildId,
      body: { actorDiscordId: session.discordUserId },
    });
  } catch (error) {
    if (eventId) {
      revalidatePath("/");
      revalidatePath(`/events/${eventId}`);
      return {
        ok: false,
        message: `Event created (${eventId}), but Discord posting failed: ${actionErrorMessage(error)}`,
      };
    }
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath("/");
  redirect(`/events/${eventId}`);
}

export async function createRecurringEventAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();

  const submittedGuildId = valueOf(formData, "guildId");
  const guildId = resolveAuthorizedGuildId(session, submittedGuildId);
  if (!guildId) return { ok: false, message: "Not authorized for that guild." };

  const channelId =
    valueOf(formData, "channelId") || process.env.DISCORD_EVENT_CHANNEL_ID;
  if (!channelId) return { ok: false, message: "Select a channel or set DISCORD_EVENT_CHANNEL_ID." };

  const weekday = valueOf(formData, "weekday") || "FRI";
  const intervalWeeks = valueOf(formData, "intervalWeeks") === "2" ? 2 : 1;
  const recurrenceRule = intervalWeeks === 2 ? `WEEKLY:${weekday}:2` : `WEEKLY:${weekday}`;

  let seriesId: string;
  try {
    const series = await artemisApi<{ id: string }>("/api/v1/series", {
      method: "POST",
      guildId,
      body: {
        guildId,
        name: valueOf(formData, "title"),
        defaultChannelId: channelId,
        recurrenceRule,
        defaultGameSystem: optionalValueOf(formData, "gameSystem"),
        defaultCapacity: capacityOf(formData, "capacity") ?? undefined,
        defaultStartHour: parseInt(valueOf(formData, "startTime").split(":")[0] ?? "18", 10),
        defaultStartMinute: parseInt(valueOf(formData, "startTime").split(":")[1] ?? "0", 10),
        defaultDurationMinutes: parseInt(valueOf(formData, "durationMinutes") || "240", 10),
        defaultDescription: optionalValueOf(formData, "description"),
        defaultImageUrl: optionalValueOf(formData, "imageUrl"),
        createdByDiscordId: session.discordUserId,
        eventType: buildEventTypeOverrides(formData),
      },
    });
    seriesId = series.id;

    // Generate + publish the first occurrence so "create recurring event" is as
    // quick as creating a one-off — the series page handles future generation.
    const generated = await artemisApi<{ events: Array<{ id: string }> }>(
      `/api/v1/series/${seriesId}/generate`,
      { method: "POST", guildId, body: { count: 1 } },
    );
    if (generated.events[0]) {
      await artemisApi(`/api/v1/events/${generated.events[0].id}/publish`, {
        method: "POST",
        guildId,
        body: { actorDiscordId: session.discordUserId },
      });
    }
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath("/");
  revalidatePath("/series");
  redirect(`/series/${seriesId}`);
}

export async function updateEventAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  try {
    const timeZone =
      valueOf(formData, "timezone") || defaultEventTimeZone;
    const date = valueOf(formData, "date");
    const startAt = date
      ? parseEventDateTimeParts(date, valueOf(formData, "startTime"), timeZone)
      : undefined;
    let endAt = date
      ? parseEventDateTimeParts(date, valueOf(formData, "endTime"), timeZone)
      : undefined;
    if (startAt && endAt && endAt <= startAt)
      endAt = new Date(endAt.getTime() + 24 * 60 * 60 * 1000);

    const shortageAlertRaw = optionalValueOf(formData, "shortageAlertHoursBefore");
    const reminderHours = parseReminderHours(valueOf(formData, "attendeeReminderHours"));
    if (typeof reminderHours === "string") return { ok: false, message: reminderHours };
    await artemisApi(`/api/v1/events/${eventId}`, {
      method: "PATCH",
      guildId: session.activeGuildId,
      body: {
        title: optionalValueOf(formData, "title"),
        description: valueOf(formData, "description") || null,
        imageUrl: valueOf(formData, "imageUrl") || null,
        gameSystem: optionalValueOf(formData, "gameSystem"),
        capacity: formData.has("capacity") ? capacityOf(formData, "capacity") : undefined,
        startAt: startAt?.toISOString(),
        endAt: endAt?.toISOString(),
        shortageAlertHoursBefore: shortageAlertRaw ? parseInt(shortageAlertRaw, 10) : null,
        attendeeReminderOffsetsMinutes: reminderHours,
        attendeeReminderText: valueOf(formData, "attendeeReminderText") || null,
        actorDiscordId: session.discordUserId,
        applyToFuture: valueOf(formData, "applyToFuture") === "true",
      },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "Event updated." };
}

export async function createSeriesAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const guildId = session.activeGuildId;

  let seriesId: string;
  try {
    const defaultChannelId =
      valueOf(formData, "defaultChannelId") || process.env.DISCORD_EVENT_CHANNEL_ID || "";
    if (!defaultChannelId)
      return { ok: false, message: "Set DISCORD_EVENT_CHANNEL_ID or enter a channel ID." };
    if (valueOf(formData, "scheduleBuilder") && !valueOf(formData, "recurrenceSpec"))
      return { ok: false, message: "Fix the schedule first (see the message under it)." };

    const series = await artemisApi<{ id: string }>("/api/v1/series", {
      method: "POST",
      guildId,
      body: {
        guildId,
        name: valueOf(formData, "name"),
        defaultChannelId,
        // Q02: the schedule builder sends a full spec; old forms send a weekday.
        ...(valueOf(formData, "recurrenceSpec")
          ? { recurrenceSpec: JSON.parse(valueOf(formData, "recurrenceSpec")) }
          : { recurrenceRule: `WEEKLY:${valueOf(formData, "weekday") || "FRI"}` }),
        defaultGameSystem: optionalValueOf(formData, "gameSystem"),
        defaultStartHour: parseInt(valueOf(formData, "startHour") || "18", 10),
        defaultStartMinute: parseInt(valueOf(formData, "startMinute") || "0", 10),
        defaultDurationMinutes: parseInt(valueOf(formData, "durationMinutes") || "240", 10),
        createdByDiscordId: session.discordUserId,
      },
    });
    seriesId = series.id;
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath("/series");
  redirect(`/series/${seriesId}`);
}

export async function generateOccurrencesAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const seriesId = valueOf(formData, "seriesId");
  const count = parseInt(valueOf(formData, "count") || "4", 10);

  try {
    const result = await artemisApi<{ created: number; events: Array<{ id: string; startAt: string }> }>(
      `/api/v1/series/${seriesId}/generate`,
      {
        method: "POST",
        guildId: session.activeGuildId,
        body: { count, ...(valueOf(formData, "requestId") ? { requestId: valueOf(formData, "requestId") } : {}) },
      },
    );
    revalidatePath(`/series/${seriesId}`);
    revalidatePath("/");
    const alreadyThere = result.events.length - result.created;
    return {
      ok: true,
      message:
        `Generated ${result.created} event(s).` +
        (alreadyThere > 0 ? ` ${alreadyThere} slot(s) already existed and were not duplicated.` : ""),
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function runAssignmentsAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  try {
    const result = await artemisApi<{
      decisions?: unknown[];
      warnings?: unknown[];
    }>(`/api/v1/events/${eventId}/assignments/run`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: { actorDiscordId: session.discordUserId },
    });
    revalidatePath(`/events/${eventId}`);
    return {
      ok: true,
      message: `Assignment complete. Decisions: ${result.decisions?.length ?? 0}. Warnings: ${result.warnings?.length ?? 0}.`,
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function publishDiscordPostAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  try {
    const result = await artemisApi<{ channelId: string; messageId: string }>(
      `/api/v1/events/${eventId}/publish`,
      {
        method: "POST",
        guildId: session.activeGuildId,
        body: { actorDiscordId: session.discordUserId },
      },
    );
    revalidatePath(`/events/${eventId}`);
    return {
      ok: true,
      message: `Discord post ready: ${result.channelId}/${result.messageId}.`,
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function cancelEventAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  try {
    await artemisApi(`/api/v1/events/${eventId}`, {
      method: "DELETE",
      guildId: session.activeGuildId,
      body: { actorDiscordId: session.discordUserId },
    });
    revalidatePath("/");
    revalidatePath(`/events/${eventId}`);
    return { ok: true, message: "Event cancelled." };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function lockAssignmentsAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  try {
    const result = await artemisApi<{ lockedAt: string; decisions: number; warnings: unknown[] }>(
      `/api/v1/events/${eventId}/assignments/lock`,
      {
        method: "POST",
        guildId: session.activeGuildId,
        body: {
          actorDiscordId: session.discordUserId,
          reason: optionalValueOf(formData, "reason"),
        },
      },
    );
    revalidatePath(`/events/${eventId}`);
    return {
      ok: true,
      message: `Assignments locked. ${result.decisions} confirmed. Warnings: ${result.warnings?.length ?? 0}.`,
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function backupDmActionAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  const participantId = valueOf(formData, "participantId");
  const action = valueOf(formData, "action") as "pull" | "release" | "decline";

  try {
    await artemisApi(`/api/v1/events/${eventId}/backup-dm/action`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        actorDiscordId: session.discordUserId,
        participantId,
        action,
        reason: optionalValueOf(formData, "reason"),
      },
    });
    revalidatePath(`/events/${eventId}`);
    const labels = { pull: "pulled to DM", release: "released", decline: "marked declined" };
    return { ok: true, message: `Backup DM ${labels[action] ?? action}.` };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function retryEventRoleAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  try {
    const result = await artemisApi<{ ok: boolean; discordRoleId?: string; error?: string }>(
      `/api/v1/events/${eventId}/roles/retry`,
      { method: "POST", guildId: session.activeGuildId },
    );
    revalidatePath(`/events/${eventId}`);
    if (result.ok) {
      return { ok: true, message: `Discord role created: ${result.discordRoleId}` };
    }
    return { ok: false, message: result.error ?? "Role creation failed." };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function updateSettingsAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const guildId = session.activeGuildId;

  // The form is read-only for others, but the action is what actually saves.
  const current = await artemisApi<{ adminRoleIds?: string[] }>(`/api/v1/guild-settings?guildId=${guildId}`, {
    guildId,
  }).catch(() => null);
  if (!current || !canEditSettings(session, current.adminRoleIds)) {
    return { ok: false, message: "Only the server owner, people with Manage Server, and admin roles can change settings." };
  }

  const parseIds = (key: string) =>
    valueOf(formData, key)
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  try {
    await artemisApi(`/api/v1/guild-settings/${guildId}`, {
      method: "PATCH",
      guildId,
      body: {
        defaultTimezone: optionalValueOf(formData, "defaultTimezone"),
        defaultEventChannelId: optionalValueOf(formData, "defaultEventChannelId"),
        feedbackFormUrl: valueOf(formData, "feedbackFormUrl") || null,
        staffRoleIds: parseIds("staffRoleIds"),
        adminRoleIds: parseIds("adminRoleIds"),
        ambassadorRoleIds: parseIds("ambassadorRoleIds"),
        normalRoleIds: parseIds("normalRoleIds"),
        heroicRoleIds: parseIds("heroicRoleIds"),
        temporaryRoleCleanupDays: valueOf(formData, "temporaryRoleCleanupDays")
          ? parseInt(valueOf(formData, "temporaryRoleCleanupDays"), 10)
          : undefined,
        attendeeDmsEnabled: formData.get("attendeeDmsEnabled") === "on",
        nativeEventsEnabled: formData.get("nativeEventsEnabled") === "on",
      },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath("/settings");
  return { ok: true, message: "Settings saved." };
}

export async function registerAmbassadorAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const guildId = session.activeGuildId;

  try {
    await artemisApi("/api/v1/ambassadors", {
      method: "POST",
      guildId,
      body: {
        guildId,
        discordUserId: valueOf(formData, "discordUserId"),
        displayName: valueOf(formData, "displayName"),
        supportedGameSystems: valueOf(formData, "supportedGameSystems")
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        defaultSoftCap: parseInt(valueOf(formData, "defaultSoftCap") || "6", 10),
        defaultHardCap: parseInt(valueOf(formData, "defaultHardCap") || "7", 10),
        defaultTableType: valueOf(formData, "defaultTableType") || "MIXED",
        notes: optionalValueOf(formData, "notes"),
      },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath("/ambassadors");
  return { ok: true, message: "Ambassador registered." };
}

export async function updateAmbassadorAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const ambassadorId = valueOf(formData, "ambassadorId");

  try {
    await artemisApi(`/api/v1/ambassadors/${ambassadorId}`, {
      method: "PATCH",
      guildId: session.activeGuildId,
      body: {
        displayName: optionalValueOf(formData, "displayName"),
        supportedGameSystems: valueOf(formData, "supportedGameSystems")
          ? valueOf(formData, "supportedGameSystems")
              .split(/[\n,]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined,
        defaultSoftCap: valueOf(formData, "defaultSoftCap")
          ? parseInt(valueOf(formData, "defaultSoftCap"), 10)
          : undefined,
        defaultHardCap: valueOf(formData, "defaultHardCap")
          ? parseInt(valueOf(formData, "defaultHardCap"), 10)
          : undefined,
        defaultTableType: optionalValueOf(formData, "defaultTableType"),
        active: valueOf(formData, "active") === "true",
        notes: valueOf(formData, "notes") || null,
        dmCountLast30Days: valueOf(formData, "dmCountLast30Days")
          ? parseInt(valueOf(formData, "dmCountLast30Days"), 10)
          : undefined,
        backupPullCountLast90Days: valueOf(formData, "backupPullCountLast90Days")
          ? parseInt(valueOf(formData, "backupPullCountLast90Days"), 10)
          : undefined,
        lastDmDate: valueOf(formData, "lastDmDate") || null,
      },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/ambassadors/${ambassadorId}`);
  revalidatePath("/ambassadors");
  return { ok: true, message: "Ambassador updated." };
}

export async function deregisterAmbassadorAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const ambassadorId = valueOf(formData, "ambassadorId");

  try {
    await artemisApi(`/api/v1/ambassadors/${ambassadorId}`, {
      method: "DELETE",
      guildId: session.activeGuildId,
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath("/ambassadors");
  redirect("/ambassadors");
}

export async function upsertEligibilityRuleAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  const parseIds = (key: string) =>
    valueOf(formData, key)
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  try {
    await artemisApi(`/api/v1/events/${eventId}/eligibility/rules`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        signupRole: valueOf(formData, "signupRole"),
        allowedDiscordRoleIds: parseIds("allowedDiscordRoleIds"),
        requiredDiscordRoleIds: parseIds("requiredDiscordRoleIds"),
        deniedDiscordRoleIds: parseIds("deniedDiscordRoleIds"),
        requiresApproval: valueOf(formData, "requiresApproval") === "true",
      },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "Eligibility rule saved." };
}

export async function removeRsvpAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  const discordUserId = valueOf(formData, "discordUserId");

  try {
    await artemisApi(`/api/v1/events/${eventId}/rsvps/${discordUserId}`, {
      method: "DELETE",
      guildId: session.activeGuildId,
      body: { actorDiscordId: session.discordUserId },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "RSVP removed." };
}

export async function confirmAttendanceAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  const participantIds = formData.getAll("participantId").map(String);
  const records = participantIds.map((participantId) => ({
    eventParticipantId: participantId,
    status: valueOf(formData, `status_${participantId}`) || "ATTENDED",
    notes: optionalValueOf(formData, `notes_${participantId}`),
  }));

  try {
    await artemisApi(`/api/v1/events/${eventId}/attendance`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: { actorDiscordId: session.discordUserId, records },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "Attendance recorded." };
}

export async function createTableAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  const hostId = valueOf(formData, "hostDiscordId") || session.discordUserId;
  const isMe = hostId === session.discordUserId;

  try {
    const table = await artemisApi<{
      title: string;
      tableType: string;
      softCap: number;
      hardCap: number;
    }>(`/api/v1/events/${eventId}/tables`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        ambassadorDiscordId: hostId,
        // Another host keeps the name on their Ambassadors profile.
        ambassadorDisplayName: isMe ? session.username : undefined,
        actorDiscordId: session.discordUserId,
        // Live test 2026-12-05: this used to replace the host's existing table.
        ifHostHasTable: "reject",
        title: optionalValueOf(formData, "title"),
        // The form only shows a type for D&D events with Normal/Heroic signups.
        tableType: valueOf(formData, "tableType") || "MIXED",
        softCap: valueOf(formData, "softCap") || "6",
        hardCap: valueOf(formData, "hardCap") || "7",
      },
    });
    revalidatePath(`/events/${eventId}`);
    return {
      ok: true,
      message: `Added ${table.title} (${table.softCap} to ${table.hardCap} seats).`,
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function updateEventTypeAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");

  try {
    await artemisApi(`/api/v1/events/${eventId}/event-type`, {
      method: "PATCH",
      guildId: session.activeGuildId,
      body: buildEventTypeOverrides(formData),
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "Signup options updated." };
}

export async function updateSeriesEventTypeAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const seriesId = valueOf(formData, "seriesId");

  try {
    await artemisApi(`/api/v1/series/${seriesId}/event-type`, {
      method: "PATCH",
      guildId: session.activeGuildId,
      body: buildEventTypeOverrides(formData),
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }

  revalidatePath(`/series/${seriesId}`);
  return { ok: true, message: "Series signup options updated." };
}

function valueOf(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function optionalValueOf(formData: FormData, key: string) {
  const value = valueOf(formData, key);
  return value || undefined;
}

function buildEventTypeOverrides(formData: FormData) {
  // A sentinel field marks that the signup-options section was submitted.
  // Unchecked checkboxes don't appear in FormData, so without the sentinel
  // we can't distinguish "user left it unchecked" from "section not shown".
  // K01: the kind is always sent; switches left out take the kind's preset.
  const kind = optionalValueOf(formData, "kind") as EventKind | undefined;
  if (!formData.has("_signupOptionsSubmitted")) return kind ? { kind } : undefined;

  const checked = (key: string) => formData.get(key) !== null;
  // Blank label fields go back to the kind's default words.
  const label = (key: string) => valueOf(formData, key) || null;
  return {
    name: optionalValueOf(formData, "eventTypeName"),
    kind,
    attendeeLabel: label("attendeeLabel"),
    hostLabel: label("hostLabel"),
    groupLabel: label("groupLabel"),
    requiresRsvp: checked("requiresRsvp"),
    allowsGuests: checked("allowsGuests"),
    maxGuestsPerRsvp: parseInt(valueOf(formData, "maxGuestsPerRsvp") || "3", 10),
    requiresAmbassadors: checked("requiresAmbassadors"),
    requiresTableAssignment: checked("requiresTableAssignment"),
    usesPlayerCategories: checked("usesPlayerCategories"),
    createsTemporaryRoles: checked("createsTemporaryRoles"),
    requiresAttendanceConfirmation: checked("requiresAttendanceConfirmation"),
    sendsFeedbackPrompts: checked("sendsFeedbackPrompts"),
    usesWaitlist: checked("usesWaitlist"),
    allowsNameOnlyWalkIns: checked("allowsNameOnlyWalkIns"),
  };
}

function resolveAuthorizedGuildId(
  session: { activeGuildId: string; isPlatformAdmin: boolean; guilds: Array<{ guildId: string }> },
  submittedGuildId: string,
): string | null {
  if (!submittedGuildId) return session.activeGuildId;
  if (session.isPlatformAdmin) return submittedGuildId;
  if (session.guilds.some((g) => g.guildId === submittedGuildId)) return submittedGuildId;
  return null;
}

function actionErrorMessage(error: unknown) {
  if (error instanceof EventDateTimeInputError) return error.message;
  if (!(error instanceof Error)) return "The action failed.";

  const validationMessage = parseApiValidationMessage(error.message);
  return validationMessage ?? error.message;
}

function parseApiValidationMessage(message: string) {
  const jsonStart = message.indexOf("{");
  if (jsonStart === -1) return undefined;

  try {
    const body = JSON.parse(message.slice(jsonStart)) as {
      message?: string;
      issues?: Array<{ path: string; message: string }>;
    };
    if (Array.isArray(body.issues) && body.issues.length) {
      return body.issues
        .slice(0, 3)
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join("\n");
    }
    return body.message;
  } catch {
    return undefined;
  }
}

// Blank means no limit (null). Bad numbers are left for the API to reject.
function capacityOf(formData: FormData, key: string): number | null {
  const value = valueOf(formData, key);
  return value ? Number(value) : null;
}

// "24, 2" -> [1440, 120]. Blank means no reminders for this event. Returns an
// error message string when the input is not a list of hours.
function parseReminderHours(raw: string): number[] | string {
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean);
  const minutes: number[] = [];
  for (const part of parts) {
    const hours = Number(part);
    if (!Number.isFinite(hours) || hours <= 0) {
      return "Reminder times must be hours before the event, like 24 or 24, 2.";
    }
    minutes.push(Math.round(hours * 60));
  }
  return minutes;
}

// P03: read a natural-language time ("fri 6pm", "next saturday 1pm for 4h")
// in the event's timezone and return the exact date and times so the form
// can be filled in and reviewed before anything is created.
export type TimePreview =
  | { ok: true; date: string; startTime: string; endTime: string; description: string }
  | { ok: false; message: string };

export async function previewEventTimeAction(text: string, timeZone: string): Promise<TimePreview> {
  await requireSession();
  try {
    const time = parseNaturalEventTime({
      text,
      now: new Date(),
      timeZone: timeZone || defaultEventTimeZone,
    });
    return { ok: true, ...time.local, description: describeEventTime(time) };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof EventDateTimeInputError ? error.message : "Artemis could not read that time.",
    };
  }
}

// ─── Calendar feeds (P04, staff) ──────────────────────────────────────────

export type CalendarFeedActionState = ActionState & { url?: string; webcalUrl?: string };

export async function createCalendarFeedAction(
  _state: CalendarFeedActionState = emptyState,
  formData: FormData,
): Promise<CalendarFeedActionState> {
  const session = await requireSession();
  const scope = valueOf(formData, "scope") === "SERIES" ? "SERIES" : "GUILD";
  try {
    const result = await artemisApi<{ url: string; webcalUrl: string }>("/api/v1/calendar-feeds", {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        guildId: session.activeGuildId,
        scope,
        seriesId: scope === "SERIES" ? optionalValueOf(formData, "seriesId") : undefined,
        label: optionalValueOf(formData, "label"),
        createdByDiscordId: session.discordUserId,
      },
    });
    revalidatePath("/calendar");
    // The link is shown once; only its hash is stored.
    return { ok: true, message: "Calendar link created. Copy it now; it won't be shown again.", ...result };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function revokeCalendarFeedAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const feedId = valueOf(formData, "feedId");
  try {
    await artemisApi(`/api/v1/calendar-feeds/${encodeURIComponent(feedId)}`, {
      method: "DELETE",
      guildId: session.activeGuildId,
    });
    revalidatePath("/calendar");
    return { ok: true, message: "Link turned off. Calendars using it stop updating." };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function revokeAllPersonalFeedsAction(
  _state: ActionState = emptyState,
  _formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  try {
    const result = await artemisApi<{ revoked: number }>("/api/v1/calendar-feeds/personal/revoke-all", {
      method: "POST",
      guildId: session.activeGuildId,
      body: { guildId: session.activeGuildId },
    });
    revalidatePath("/calendar");
    return { ok: true, message: `Turned off ${result.revoked} personal link(s). Members can make new ones from the bot.` };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

// ─── P05: duplicate events and templates ────────────────────────────────────
// Each form carries a requestId made when the form opens, so a double submit
// or a retried request creates one copy, not two. Copies are drafts: nothing
// goes to Discord until staff press Publish on the new event.

function copyTiming(formData: FormData) {
  const timeZone = valueOf(formData, "timezone") || defaultEventTimeZone;
  const date = valueOf(formData, "date");
  const startAt = parseEventDateTimeParts(date, valueOf(formData, "startTime"), timeZone);
  const endTime = valueOf(formData, "endTime");
  let endAt: Date | undefined;
  if (endTime) {
    endAt = parseEventDateTimeParts(date, endTime, timeZone);
    if (endAt <= startAt) endAt = new Date(endAt.getTime() + 24 * 60 * 60 * 1000);
  }
  return { startAt: startAt.toISOString(), endAt: endAt?.toISOString() };
}

export async function duplicateEventAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  let newId: string;
  try {
    const copy = await artemisApi<{ id: string }>(`/api/v1/events/${eventId}/duplicate`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        requestId: valueOf(formData, "requestId"),
        actorDiscordId: session.discordUserId,
        title: optionalValueOf(formData, "title"),
        ...copyTiming(formData),
      },
    });
    newId = copy.id;
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath("/");
  redirect(`/events/${newId}`);
}

export async function saveTemplateAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  try {
    const template = await artemisApi<{ name: string }>(`/api/v1/events/${eventId}/template`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        requestId: valueOf(formData, "requestId"),
        actorDiscordId: session.discordUserId,
        name: valueOf(formData, "name"),
      },
    });
    revalidatePath("/templates");
    return { ok: true, message: `Saved template "${template.name}".` };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}

export async function createFromTemplateAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const templateId = valueOf(formData, "templateId");
  let newId: string;
  try {
    const event = await artemisApi<{ id: string }>(`/api/v1/event-templates/${templateId}/events`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        requestId: valueOf(formData, "requestId"),
        actorDiscordId: session.discordUserId,
        title: optionalValueOf(formData, "title"),
        channelId: optionalValueOf(formData, "channelId"),
        ...copyTiming(formData),
      },
    });
    newId = event.id;
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath("/");
  redirect(`/events/${newId}`);
}

export async function deleteTemplateAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  try {
    await artemisApi(`/api/v1/event-templates/${valueOf(formData, "templateId")}`, {
      method: "DELETE",
      guildId: session.activeGuildId,
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath("/templates");
  return { ok: true, message: "Template deleted." };
}

// ─── P07: pinned weekly digest ──────────────────────────────────────────────

export async function createWeeklyDigestAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  try {
    await artemisApi("/api/v1/weekly-digests", {
      method: "POST",
      guildId: session.activeGuildId,
      body: {
        guildId: session.activeGuildId,
        channelId: valueOf(formData, "channelId"),
        actorDiscordId: session.discordUserId,
      },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath("/settings");
  return { ok: true, message: "Weekly digest posted." };
}

export async function refreshWeeklyDigestAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  try {
    await artemisApi(`/api/v1/weekly-digests/${valueOf(formData, "digestId")}/refresh`, {
      method: "POST",
      guildId: session.activeGuildId,
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath("/settings");
  return { ok: true, message: "Updated." };
}

export async function removeWeeklyDigestAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  try {
    await artemisApi(`/api/v1/weekly-digests/${valueOf(formData, "digestId")}`, {
      method: "DELETE",
      guildId: session.activeGuildId,
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath("/settings");
  return { ok: true, message: "Weekly digest removed." };
}

// ─── Q08: scheduled publish ─────────────────────────────────────────────────

export async function schedulePublishAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  try {
    const timeZone = valueOf(formData, "timezone") || defaultEventTimeZone;
    const publishAt = parseEventDateTimeParts(valueOf(formData, "date"), valueOf(formData, "time"), timeZone);
    await artemisApi(`/api/v1/events/${eventId}/publish-schedule`, {
      method: "POST",
      guildId: session.activeGuildId,
      body: { publishAt: publishAt.toISOString(), actorDiscordId: session.discordUserId },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "Publish time saved." };
}

export async function unschedulePublishAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const eventId = valueOf(formData, "eventId");
  try {
    await artemisApi(`/api/v1/events/${eventId}/publish-schedule`, {
      method: "DELETE",
      guildId: session.activeGuildId,
      body: { actorDiscordId: session.discordUserId },
    });
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
  revalidatePath(`/events/${eventId}`);
  return { ok: true, message: "Automatic publish turned off." };
}

// ─── Q02: series schedule and template edits ────────────────────────────────

export async function updateSeriesScheduleAction(
  _state: ActionState = emptyState,
  formData: FormData,
): Promise<ActionState> {
  const session = await requireSession();
  const seriesId = valueOf(formData, "seriesId");
  const scope = valueOf(formData, "scope") === "THIS_AND_FOLLOWING" ? "THIS_AND_FOLLOWING" : "TEMPLATE_ONLY";
  const spec = valueOf(formData, "recurrenceSpec");
  if (!spec) return { ok: false, message: "Fix the schedule first (see the message under it)." };

  // Send only what changed, so "this and following" doesn't rewrite fields
  // nobody touched.
  const body: Record<string, unknown> = { actorDiscordId: session.discordUserId, scope };
  if (scope === "THIS_AND_FOLLOWING") body.fromEventId = valueOf(formData, "fromEventId");
  if (spec !== valueOf(formData, "orig_spec")) body.recurrenceSpec = JSON.parse(spec);
  if (valueOf(formData, "title") !== valueOf(formData, "orig_title")) body.defaultTitle = valueOf(formData, "title");
  if (valueOf(formData, "gameSystem") !== valueOf(formData, "orig_gameSystem"))
    body.defaultGameSystem = valueOf(formData, "gameSystem");
  if (valueOf(formData, "description") !== valueOf(formData, "orig_description"))
    body.defaultDescription = valueOf(formData, "description") || null;
  if (valueOf(formData, "time") !== valueOf(formData, "orig_time")) {
    const [h, m] = valueOf(formData, "time").split(":").map((x) => parseInt(x, 10));
    body.defaultStartHour = h;
    body.defaultStartMinute = m;
  }
  if (valueOf(formData, "duration") !== valueOf(formData, "orig_duration"))
    body.defaultDurationMinutes = parseInt(valueOf(formData, "duration"), 10);

  try {
    const result = await artemisApi<{ revision: number; applied: number; skippedDetached: number }>(
      `/api/v1/series/${seriesId}/schedule`,
      { method: "PATCH", guildId: session.activeGuildId, body },
    );
    revalidatePath(`/series/${seriesId}`);
    if (scope === "TEMPLATE_ONLY") return { ok: true, message: "Saved. New events will use these settings." };
    return {
      ok: true,
      message:
        `Saved and updated ${result.applied} event${result.applied === 1 ? "" : "s"}.` +
        (result.skippedDetached ? ` ${result.skippedDetached} edited on their own were left as they are.` : ""),
    };
  } catch (error) {
    return { ok: false, message: actionErrorMessage(error) };
  }
}
