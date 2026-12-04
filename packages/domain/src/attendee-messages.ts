// P02: signup confirmations and attendee reminders. Policy, delivery keys and
// player-facing copy only; scheduling and Discord delivery live in the API.

import { z } from "zod";
import { discordTimestamp, type SignupView } from "./signup-view.js";
import { capitalize } from "./event-kinds.js";

// ─── Reminder policy ────────────────────────────────────────────────────────

export const ATTENDEE_REMINDER_LIMITS = {
  maxCount: 3,
  minOffsetMinutes: 30,
  // One week; also bounds how far ahead the reminder sweep looks.
  maxOffsetMinutes: 7 * 24 * 60,
  maxTextLength: 300,
} as const;

export const DEFAULT_ATTENDEE_REMINDER_OFFSETS_MINUTES = [24 * 60];

export const attendeeReminderOffsetsSchema = z
  .array(
    z
      .number()
      .int()
      .min(ATTENDEE_REMINDER_LIMITS.minOffsetMinutes)
      .max(ATTENDEE_REMINDER_LIMITS.maxOffsetMinutes),
  )
  .max(ATTENDEE_REMINDER_LIMITS.maxCount, `At most ${ATTENDEE_REMINDER_LIMITS.maxCount} reminders per event`)
  .transform((offsets) => [...new Set(offsets)].sort((a, b) => b - a));

export const attendeeReminderTextSchema = z
  .string()
  .trim()
  .max(ATTENDEE_REMINDER_LIMITS.maxTextLength)
  .transform((text) => text || null)
  .nullable();

// Offsets whose send time is still in the future. A reminder whose time has
// passed is never created, so late signups and late-created events do not get
// a burst of expired reminders.
export function upcomingReminderOffsets(startAt: Date, offsets: number[], now: Date): number[] {
  return offsets.filter((offset) => startAt.getTime() - offset * 60_000 > now.getTime());
}

// ─── Delivery keys ──────────────────────────────────────────────────────────

// One confirmation per signup: re-clicking Join does not resend, re-joining
// after a cancel (new signupVersion) does.
export function rsvpConfirmationDeliveryKey(eventId: string, discordUserId: string, signupVersion: number) {
  return `${eventId}:RSVP_CONFIRMATION:${discordUserId}:v${signupVersion}`;
}

// The start time is part of the key, so a reschedule produces new reminders
// instead of reusing ones computed for the old time. Several offsets for one
// person never collide.
export function attendeeReminderFanoutKey(eventId: string, offsetMinutes: number, startAt: Date) {
  return `${eventId}:ATTENDEE_REMINDER:${offsetMinutes}:${startAt.getTime()}`;
}

export function attendeeReminderDeliveryKey(fanoutKey: string, discordUserId: string) {
  return `${fanoutKey}:${discordUserId}`;
}

export function parseAttendeeReminderKey(
  key: string,
): { eventId: string; offsetMinutes: number; startAtMs: number; discordUserId: string | null } | null {
  const match = /^([^:]+):ATTENDEE_REMINDER:(\d+):(\d+)(?::(\d+))?$/.exec(key);
  if (!match) return null;
  return {
    eventId: match[1],
    offsetMinutes: Number(match[2]),
    startAtMs: Number(match[3]),
    discordUserId: match[4] ?? null,
  };
}

export function parseRsvpConfirmationKey(key: string): { signupVersion: number } | null {
  const match = /:RSVP_CONFIRMATION:\d+:v(\d+)$/.exec(key);
  return match ? { signupVersion: Number(match[1]) } : null;
}

// ─── Copy ───────────────────────────────────────────────────────────────────

// Organizer-written text goes into DMs; it must not ping anyone. Delivery also
// sets allowed_mentions to none, this keeps the text readable as well.
export function sanitizeOrganizerText(text: string | null | undefined): string | null {
  if (!text) return null;
  const cleaned = text
    .replace(/@(everyone|here)/gi, "@​$1")
    .replace(/<@[!&]?\d+>/g, "")
    .replace(/\s+\n/g, "\n")
    .trim()
    .slice(0, ATTENDEE_REMINDER_LIMITS.maxTextLength);
  return cleaned || null;
}

const MANAGE_LINE = "Use **My signup** on the event post to make changes or turn these messages off.";

function when(startAt: Date | string) {
  return `${discordTimestamp(startAt, "F")} (${discordTimestamp(startAt, "R")})`;
}

const CATEGORY_LABEL: Record<string, string> = { NORMAL: "Normal", HEROIC: "Heroic", MIXED: "Mixed" };

export function rsvpConfirmationMessage(input: {
  eventTitle: string;
  startAt: Date | string;
  view: SignupView;
}): string | null {
  const { view } = input;
  if (view.state !== "PLAYER" && view.state !== "PLAYER_BACKUP") return null;
  const lines = [
    `You're signed up for **${input.eventTitle}**${view.category ? ` as **${CATEGORY_LABEL[view.category]}**` : ""}.`,
    `It starts ${when(input.startAt)}.`,
  ];
  if (view.guests.length) lines.push(`Guests: ${view.guests.join(", ")}`);
  if (view.assignmentsAt) {
    lines.push(
      `${capitalize(view.wording.groups)} are assigned ${discordTimestamp(view.assignmentsAt, "f")}. Artemis will tell you where you're sitting.`,
    );
  }
  lines.push(MANAGE_LINE);
  return lines.join("\n");
}

export type ReminderRecipient =
  | { kind: "PLAYER"; view: SignupView }
  | { kind: "GUEST"; ownerName: string }
  | { kind: "HOST"; tableTitle: string };

export function attendeeReminderMessage(input: {
  eventTitle: string;
  startAt: Date | string;
  recipient: ReminderRecipient;
  organizerText?: string | null;
}): string | null {
  const { recipient } = input;
  const lines: string[] = [];

  if (recipient.kind === "PLAYER") {
    const { view } = recipient;
    if (view.state === "WAITLISTED") {
      // Never confirmed-seat language for the waitlist.
      lines.push(`Reminder: **${input.eventTitle}** starts ${when(input.startAt)}.`);
      lines.push(
        view.wording.seated
          ? "You're on the waitlist and don't have a seat yet. If one opens, Artemis will let you know."
          : "You're on the waitlist. If a spot opens, you'll move up automatically.",
      );
    } else if (view.state === "PLAYER" || view.state === "PLAYER_BACKUP") {
      lines.push(`Reminder: you're signed up for **${input.eventTitle}**, starting ${when(input.startAt)}.`);
      if (view.tableTitle) lines.push(`Your ${view.wording.group}: **${view.tableTitle}**`);
      else if (view.assignmentsAt) {
        lines.push(`${capitalize(view.wording.groups)} are assigned ${discordTimestamp(view.assignmentsAt, "f")}.`);
      }
    } else {
      return null;
    }
    if (view.guests.length) lines.push(`Your guests: ${view.guests.join(", ")}`);
  } else if (recipient.kind === "GUEST") {
    lines.push(
      `Reminder: you're coming to **${input.eventTitle}** as ${recipient.ownerName}'s guest, starting ${when(input.startAt)}.`,
    );
  } else {
    lines.push(
      `Reminder: you're running **${recipient.tableTitle}** at **${input.eventTitle}**, starting ${when(input.startAt)}.`,
    );
  }

  const organizerText = sanitizeOrganizerText(input.organizerText);
  if (organizerText) lines.push("", organizerText, "");
  lines.push(recipient.kind === "GUEST" ? "To stop these messages, use **My signup** on the event post." : MANAGE_LINE);
  return lines.join("\n");
}
