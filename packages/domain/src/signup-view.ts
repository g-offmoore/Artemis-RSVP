// P01: framework-neutral presentation for the public event post and the
// personal "My signup" panel. The bot and the API both adapt these
// descriptors to Discord; nothing here talks to Discord or the database.

import { computeAssignmentLockScheduledFor } from "./index.js";
import { capitalize, eventWording, isDnd, type EventTypeSettings, type EventWording } from "./event-kinds.js";

// ─── Vocabulary ─────────────────────────────────────────────────────────────

export type EventVocabulary = {
  usesDndCategories: boolean;
  attendeePlural: string;
  hostSingular: string;
  hostPlural: string;
};

// K01: wording for an event. With its event type, the type decides. Without
// one (old callers), the words match what the game name gave before K01.
export function wordingFor(eventType: EventTypeSettings | null | undefined, gameSystem?: string | null): EventWording {
  if (eventType) return eventWording(eventType, gameSystem);
  const game = gameSystem?.trim().toLowerCase() ?? "";
  if (isDnd(gameSystem)) return eventWording({ kind: "TTRPG" }, gameSystem);
  if (game === "daggerheart") return eventWording({ kind: "TTRPG", attendeeLabel: "Attendee" }, gameSystem);
  return eventWording({ kind: "TTRPG", attendeeLabel: "Attendee", hostLabel: "Ambassador" }, gameSystem);
}

/** @deprecated K01: use wordingFor(eventType, gameSystem). */
export function eventVocabulary(gameSystem?: string | null): EventVocabulary {
  const value = gameSystem?.trim().toLowerCase() ?? "";
  if (value === "d&d" || value === "dnd" || value.includes("dungeons")) {
    return { usesDndCategories: true, attendeePlural: "Players", hostSingular: "DM", hostPlural: "DMs" };
  }
  if (value === "daggerheart") {
    return { usesDndCategories: false, attendeePlural: "Attendees", hostSingular: "GM", hostPlural: "GMs" };
  }
  return {
    usesDndCategories: false,
    attendeePlural: "Attendees",
    hostSingular: "Ambassador",
    hostPlural: "Ambassadors",
  };
}

// ─── Custom IDs ─────────────────────────────────────────────────────────────

// Public post controls. `host:` is shared with the legacy "DM Signup" button so
// already-posted messages keep working; the other legacy IDs (rsvp:, guest:,
// assignment:, backup_dm:, cancel_rsvp:, prefs:) stay handled by the bot.
export const SIGNUP_IDS = {
  join: (eventId: string) => `join:${eventId}`,
  runTable: (eventId: string) => `host:${eventId}`,
  mySignup: (eventId: string) => `me:${eventId}`,
  // Personal panel controls (always on an ephemeral panel).
  joinAs: (eventId: string, category: SignupCategory) => `join-cat:${eventId}:${category}`,
  guests: (eventId: string) => `guest:${eventId}`,
  preferences: (eventId: string) => `prefs:${eventId}`,
  backup: (eventId: string, change: "add" | "remove") => `panel-backup:${eventId}:${change}`,
  cancel: (eventId: string) => `panel-cancel:${eventId}`,
  cancelConfirm: (eventId: string) => `panel-cancel-yes:${eventId}`,
  refresh: (eventId: string) => `me-refresh:${eventId}`,
  // P02 notification controls.
  reminders: (eventId: string, change: "off" | "on") => `panel-remind:${eventId}:${change}`,
  optionalDms: (eventId: string, change: "off" | "on") => `panel-dms:${eventId}:${change}`,
  // P04 personal calendar link. The event id only says which panel to return to.
  calendar: (eventId: string) => `me-calendar:${eventId}`,
  calendarNew: (eventId: string) => `me-calendar-new:${eventId}`,
  calendarOff: (eventId: string) => `me-calendar-off:${eventId}`,
} as const;

export type SignupCategory = "NORMAL" | "HEROIC" | "MIXED";

export type ButtonStyleName = "primary" | "secondary" | "success" | "danger";
export type ButtonDescriptor = { customId: string; label: string; style: ButtonStyleName };

// Discord allows five buttons per action row and five rows per message.
export function chunkButtons(buttons: ButtonDescriptor[], perRow = 5): ButtonDescriptor[][] {
  const rows: ButtonDescriptor[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) rows.push(buttons.slice(i, i + perRow));
  return rows.slice(0, 5);
}

// ─── Public event post ──────────────────────────────────────────────────────

export type EventPostInput = {
  id: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  gameSystem: string;
  status?: string | null;
  startAt: Date | string;
  endAt: Date | string;
  tables?: Array<{ status: string; softCap?: number | null; hardCap?: number | null }> | null;
  participants?: Array<{
    id?: string;
    participantType: string;
    assignmentEligible?: boolean | null;
    rsvpId?: string | null;
  }> | null;
  // Seating results. Someone whose seat is a waitlist entry is waiting for a
  // seat, not taking one (live test 2026-12-05: a waitlisted party of 3 made
  // the post read "3/2").
  assignments?: Array<{ eventParticipantId: string; status: string }> | null;
  // Used to leave people on the RSVP waitlist out of the counts.
  rsvps?: Array<{ id: string; status: string }> | null;
  eventType?: EventTypeSettings | null;
  capacity?: number | null;
};

export type EventPostView = {
  embed: {
    title: string;
    description: string;
    imageUrl?: string;
    fields: Array<{ name: string; value: string; inline?: boolean }>;
    footer: string;
  };
  rows: ButtonDescriptor[][];
};

const CLOSED_POST_STATUSES = new Set(["CANCELLED", "COMPLETED", "ARCHIVED"]);

export function eventPostView(event: EventPostInput): EventPostView {
  const w = wordingFor(event.eventType, event.gameSystem);
  const tables = (event.tables ?? []).filter((t) => !["CANCELLED", "COMPLETED"].includes(t.status));
  const waiting = new Set((event.rsvps ?? []).filter((r) => r.status === "WAITLISTED").map((r) => r.id));
  const participants = (event.participants ?? []).filter(
    (p) => p.assignmentEligible !== false && !(p.rsvpId && waiting.has(p.rsvpId)),
  );
  const people = participants.filter((p) => p.participantType === "PRIMARY").length;
  const guests = participants.filter((p) => p.participantType === "GUEST").length;
  const seatWaiting = waitingForSeat(event.assignments ?? [], participants);

  const fields: EventPostView["embed"]["fields"] = [
    { name: "When", value: discordTimeRange(event.startAt, event.endAt) },
  ];
  if (w.takesSignups) {
    const going = [`${w.attendees}: ${people}`];
    if (guests) going.push(`Guests: ${guests}`);
    if (w.hostsEnabled) going.push(`${w.hosts}: ${tables.length}`);
    if (waiting.size) going.push(`Waitlist: ${waiting.size}`);
    if (w.seated && seatWaiting) going.push(`Waiting for a seat: ${seatWaiting}`);
    fields.push({ name: "Signed up", value: going.join("\n"), inline: true });

    const spots = spotsLine(w, people + guests - (w.seated ? seatWaiting : 0), tables, event.capacity);
    if (spots) fields.push({ name: w.seated ? "Seats" : "Spots", value: spots, inline: true });
  }
  const statusLabel = publicStatusLabel(event.status, w);
  if (statusLabel) fields.push({ name: "Status", value: statusLabel, inline: true });

  const embed: EventPostView["embed"] = {
    title: event.title,
    description: event.description || " ",
    fields,
    footer: `Event ID: ${event.id}`,
  };
  if (event.imageUrl) embed.imageUrl = event.imageUrl;

  // Cancelled and finished events keep their post but lose every control so
  // stale buttons cannot be pressed. Events without signups have none.
  const controls: ButtonDescriptor[] = [{ customId: SIGNUP_IDS.join(event.id), label: "Join", style: "success" }];
  if (w.hostsEnabled) {
    controls.push({ customId: SIGNUP_IDS.runTable(event.id), label: `Run a ${w.group}`, style: "secondary" });
  }
  controls.push({ customId: SIGNUP_IDS.mySignup(event.id), label: "My signup", style: "primary" });
  const rows = CLOSED_POST_STATUSES.has(event.status ?? "") || !w.takesSignups ? [] : [controls];

  return { embed, rows };
}

function spotsLine(
  w: EventWording,
  taken: number,
  tables: Array<{ hardCap?: number | null }>,
  capacity?: number | null,
): string | null {
  if (!w.seated) return capacity ? `${Math.min(taken, capacity)}/${capacity}` : null;
  const hardCap = tables.reduce((sum, t) => sum + (t.hardCap ?? 0), 0);
  if (hardCap) {
    const where = `across ${tables.length} ${tables.length === 1 ? w.group : w.groups}`;
    // Before seating runs, more people can sign up than there are seats. Say
    // so instead of a count over capacity like "3/2".
    if (taken > hardCap) return `${hardCap}/${hardCap} ${where} (${taken - hardCap} more signed up)`;
    return `${taken}/${hardCap} ${where}`;
  }
  return w.hostsEnabled ? `Waiting for ${w.hosts}` : null;
}

function publicStatusLabel(status: string | null | undefined, w: EventWording): string | null {
  switch (status) {
    case "CANCELLED":
      return "Cancelled";
    case "COMPLETED":
    case "ARCHIVED":
      return "Finished";
    case "SIGNUP_CLOSED":
      return "Signups closed";
    case "LOCKED":
      return w.seated ? `${capitalize(w.groups)} assigned` : null;
    case "IN_PROGRESS":
      return "In progress";
    default:
      return null;
  }
}

function discordTimeRange(startAt: Date | string, endAt: Date | string) {
  return `${discordTimestamp(startAt, "F")} to ${discordTimestamp(endAt, "t")}\n${discordTimestamp(startAt, "R")}`;
}

export function discordTimestamp(value: Date | string, style: "F" | "R" | "t" | "f") {
  return `<t:${Math.floor(new Date(value).getTime() / 1000)}:${style}>`;
}

// ─── Personal signup view ───────────────────────────────────────────────────

export type SignupState = "NONE" | "PLAYER" | "PLAYER_BACKUP" | "WAITLISTED" | "HOST";

export type SignupPhase = "OPEN" | "NOT_OPEN" | "CLOSED" | "STARTED" | "CANCELLED" | "COMPLETED";

export type SignupAction =
  | "JOIN"
  | "RUN_TABLE"
  | "EDIT_TABLE"
  | "EDIT_GUESTS"
  | "PREFERENCES"
  | "ADD_BACKUP"
  | "REMOVE_BACKUP"
  | "CANCEL_SIGNUP"
  | "MUTE_REMINDERS"
  | "UNMUTE_REMINDERS"
  | "OPTIONAL_DMS_OFF"
  | "OPTIONAL_DMS_ON";

// P02: what the player has chosen about optional DMs. `available` is false
// when the server has not turned attendee DMs on.
export type SignupNotifications = { available: boolean; optionalDms: boolean; eventMuted: boolean };

// Statuses an assignment can hold once assignments are released (locked).
const RELEASED_SEATED = new Set(["CONFIRMED_SEATED", "ASSIGNED"]);
const RELEASED_WAITLISTED = new Set(["CONFIRMED_WAITLISTED", "WAITLISTED"]);

// A player may withdraw backup availability only while no pull is in flight
// and they have not already been moved to a DM seat.
const REMOVABLE_BACKUP_STATUSES = new Set([
  "BACKUP_AVAILABLE_AS_PLAYER",
  "BACKUP_ON_STANDBY",
  "BACKUP_DECLINED_PULL",
  "BACKUP_RELEASED_AS_PLAYER",
]);

export type SignupViewInput = {
  now: Date;
  event: {
    id: string;
    status: string;
    gameSystem: string;
    startAt: Date | string;
    signupOpensAt?: Date | string | null;
    signupClosesAt?: Date | string | null;
    assignmentLockedAt?: Date | string | null;
    assignmentLockOffsetMinutes?: number | null;
    allowsGuests: boolean;
    eventType?: EventTypeSettings | null;
  };
  rsvp: { status: string; signupRole: string; selectedCategory: string } | null;
  primary: { backupDmStatus: string | null } | null;
  // Active guests owned by the actor.
  guests: Array<{ displayName: string }>;
  hostedTable: { title: string; tableType: string; softCap: number; hardCap: number } | null;
  // The actor's own assignment. Ignored unless assignments are released.
  assignment: { status: string; tableTitle: string | null } | null;
  notifications?: SignupNotifications | null;
};

export type SignupView = {
  eventId: string;
  state: SignupState;
  phase: SignupPhase;
  usesCategories: boolean;
  hostSingular: string;
  // K01: the event's words and which parts of signup it uses.
  wording: EventWording;
  category: SignupCategory | null;
  backupAvailable: boolean;
  previousSignup: "CANCELLED" | "REMOVED" | null;
  guests: string[];
  hostedTable: SignupViewInput["hostedTable"];
  released: boolean;
  tableTitle: string | null;
  assignmentsAt: string | null;
  signupOpensAt: string | null;
  notifications: SignupNotifications | null;
  actions: SignupAction[];
};

export function buildSignupView(input: SignupViewInput): SignupView {
  const { event, rsvp, now } = input;
  const w = wordingFor(event.eventType, event.gameSystem);
  const phase = signupPhase(input);
  const released = Boolean(event.assignmentLockedAt);
  const activeRsvp = rsvp && (rsvp.status === "GOING" || rsvp.status === "WAITLISTED") ? rsvp : null;
  const releasedAssignment = released ? input.assignment : null;

  const backupAvailable = Boolean(
    activeRsvp &&
      activeRsvp.signupRole === "BACKUP_DM" &&
      input.primary?.backupDmStatus &&
      input.primary.backupDmStatus !== "BACKUP_UNAVAILABLE",
  );

  let state: SignupState = "NONE";
  if (input.hostedTable) state = "HOST";
  else if (activeRsvp) {
    const waitlisted =
      activeRsvp.status === "WAITLISTED" ||
      (releasedAssignment !== null && RELEASED_WAITLISTED.has(releasedAssignment.status));
    state = waitlisted ? "WAITLISTED" : backupAvailable ? "PLAYER_BACKUP" : "PLAYER";
  }

  const category = activeRsvp && w.usesCategories ? (activeRsvp.selectedCategory as SignupCategory) : null;

  const previousSignup =
    !activeRsvp && (rsvp?.status === "CANCELLED" || rsvp?.status === "REMOVED")
      ? (rsvp.status as "CANCELLED" | "REMOVED")
      : null;

  const isPlayer = state === "PLAYER" || state === "PLAYER_BACKUP" || state === "WAITLISTED";
  const actions: SignupAction[] = [];
  if (phase === "OPEN") {
    if (state === "NONE") {
      // Staff removal is not undone by the player re-joining.
      if (previousSignup !== "REMOVED" && w.takesSignups) actions.push("JOIN");
      if (w.hostsEnabled) actions.push("RUN_TABLE");
    } else if (state === "HOST") {
      actions.push("EDIT_TABLE");
    } else if (isPlayer) {
      if (event.allowsGuests) actions.push("EDIT_GUESTS");
      // Seating preferences only matter where people are seated, and changes
      // after assignment lock need an explicit policy.
      if (w.seated && !released) actions.push("PREFERENCES");
      // Backup hosts step in at seated events that have hosts.
      if (w.hostsEnabled && w.seated) {
        if (backupAvailable) {
          if (input.primary?.backupDmStatus && REMOVABLE_BACKUP_STATUSES.has(input.primary.backupDmStatus)) {
            actions.push("REMOVE_BACKUP");
          }
        } else {
          actions.push("ADD_BACKUP");
        }
      }
      actions.push("CANCEL_SIGNUP");
    }
  } else if (phase === "CLOSED" && isPlayer) {
    // Signups closed: players can still drop out before the event starts.
    actions.push("CANCEL_SIGNUP");
  }

  const notifications = input.notifications?.available ? input.notifications : null;
  if (notifications && (phase === "OPEN" || phase === "CLOSED" || phase === "NOT_OPEN")) {
    if (isPlayer) actions.push(notifications.eventMuted ? "UNMUTE_REMINDERS" : "MUTE_REMINDERS");
    if (state !== "NONE") actions.push(notifications.optionalDms ? "OPTIONAL_DMS_OFF" : "OPTIONAL_DMS_ON");
  }

  return {
    eventId: event.id,
    state,
    phase,
    usesCategories: w.usesCategories,
    hostSingular: w.host,
    wording: w,
    category,
    backupAvailable,
    previousSignup,
    guests: isPlayer ? input.guests.map((g) => g.displayName) : [],
    hostedTable: input.hostedTable,
    released,
    tableTitle:
      isPlayer && releasedAssignment && RELEASED_SEATED.has(releasedAssignment.status)
        ? releasedAssignment.tableTitle
        : null,
    assignmentsAt:
      !w.seated || released || phase === "CANCELLED" || phase === "COMPLETED"
        ? null
        : computeAssignmentLockScheduledFor(new Date(event.startAt), event.assignmentLockOffsetMinutes).toISOString(),
    signupOpensAt: phase === "NOT_OPEN" && event.signupOpensAt ? new Date(event.signupOpensAt).toISOString() : null,
    notifications: notifications && state !== "NONE" ? notifications : null,
    actions,
  };

  function signupPhase(i: SignupViewInput): SignupPhase {
    const e = i.event;
    if (e.status === "CANCELLED") return "CANCELLED";
    if (e.status === "COMPLETED" || e.status === "ARCHIVED") return "COMPLETED";
    if (e.status === "IN_PROGRESS" || now >= new Date(e.startAt)) return "STARTED";
    if (e.signupOpensAt && now < new Date(e.signupOpensAt)) return "NOT_OPEN";
    if (e.signupClosesAt && now > new Date(e.signupClosesAt)) return "CLOSED";
    return "OPEN";
  }
}

// ─── Panel copy and controls ────────────────────────────────────────────────

const CATEGORY_LABEL: Record<SignupCategory, string> = { NORMAL: "Normal", HEROIC: "Heroic", MIXED: "Mixed" };

// Player-facing text for the panel. `time` formats an ISO timestamp for the
// surface (Discord timestamp markup in the bot, a local string on the web).
export function signupPanelText(view: SignupView, time: (iso: string) => string): string {
  const lines: string[] = [];
  const w = view.wording;

  switch (view.state) {
    case "HOST": {
      const t = view.hostedTable!;
      const type = view.usesCategories ? `${CATEGORY_LABEL[t.tableType as SignupCategory] ?? t.tableType}, ` : "";
      lines.push(`You're running a ${w.group}: **${t.title}** (${type}${t.softCap} to ${t.hardCap} seats).`);
      break;
    }
    case "PLAYER":
    case "PLAYER_BACKUP": {
      const as = view.category ? ` as **${CATEGORY_LABEL[view.category]}**` : "";
      lines.push(`You're signed up${as}.`);
      if (view.backupAvailable) {
        lines.push(`You're also a backup ${w.host}. Artemis will ask you first if one is needed.`);
      }
      break;
    }
    case "WAITLISTED": {
      lines.push("You're on the waitlist.");
      if (w.seated) {
        const seat = view.category && view.category !== "MIXED" ? `${CATEGORY_LABEL[view.category]} seat` : "seat";
        lines.push(`No ${seat} is free right now. If one opens, you'll get it.`);
      } else {
        lines.push("The event is full. If a spot opens, you'll move up automatically.");
      }
      break;
    }
    case "NONE":
      if (view.previousSignup === "REMOVED") {
        lines.push("Staff removed your signup. Ask staff if you think that's a mistake.");
      } else if (view.previousSignup === "CANCELLED") {
        lines.push("You cancelled your signup for this event.");
      } else {
        lines.push("You're not signed up for this event.");
      }
      break;
  }

  if (view.guests.length) lines.push(`Guests: ${view.guests.join(", ")}`);

  if (view.state !== "NONE" && view.state !== "HOST") {
    if (view.tableTitle) lines.push(`Your ${w.group}: **${view.tableTitle}**`);
    else if (view.assignmentsAt) lines.push(`${capitalize(w.groups)} are assigned ${time(view.assignmentsAt)}.`);
  }

  switch (view.phase) {
    case "NOT_OPEN":
      lines.push(view.signupOpensAt ? `Signups open ${time(view.signupOpensAt)}.` : "Signups haven't opened yet.");
      break;
    case "CLOSED":
      lines.push(
        view.actions.includes("CANCEL_SIGNUP")
          ? "Signups are closed. You can still cancel."
          : "Signups are closed.",
      );
      break;
    case "STARTED":
      lines.push("This event has started. Ask staff if you need to change anything.");
      break;
    case "CANCELLED":
      lines.push("This event is cancelled.");
      break;
    case "COMPLETED":
      lines.push("This event is over.");
      break;
    case "OPEN":
      if (view.state === "HOST") lines.push(`Ask staff to remove your ${w.group}.`);
      if (view.state === "NONE" && view.actions.includes("JOIN") && view.usesCategories) {
        lines.push("Pick how you want to play.");
      }
      break;
  }

  if (view.notifications) {
    const n = view.notifications;
    if (!n.optionalDms) {
      lines.push(
        w.seated
          ? `Reminder DMs are off for you in this server. You'll still hear about your ${w.group}.`
          : "Reminder DMs are off for you in this server.",
      );
    } else if (view.state !== "HOST") {
      lines.push(n.eventMuted ? "Reminders for this event are off." : "Reminders for this event are on.");
    }
  }

  return lines.join("\n");
}

export function signupPanelButtons(view: SignupView): ButtonDescriptor[][] {
  const id = view.eventId;
  const w = view.wording;
  const buttons: ButtonDescriptor[] = [];
  for (const action of view.actions) {
    switch (action) {
      case "JOIN":
        if (view.usesCategories) {
          buttons.push(
            { customId: SIGNUP_IDS.joinAs(id, "NORMAL"), label: "Join as Normal", style: "success" },
            { customId: SIGNUP_IDS.joinAs(id, "HEROIC"), label: "Join as Heroic", style: "primary" },
          );
        } else {
          buttons.push({ customId: SIGNUP_IDS.joinAs(id, "MIXED"), label: "Join", style: "success" });
        }
        break;
      case "RUN_TABLE":
        buttons.push({ customId: SIGNUP_IDS.runTable(id), label: `Run a ${w.group}`, style: "secondary" });
        break;
      case "EDIT_TABLE":
        buttons.push({ customId: SIGNUP_IDS.runTable(id), label: `Edit my ${w.group}`, style: "secondary" });
        break;
      case "EDIT_GUESTS":
        buttons.push({ customId: SIGNUP_IDS.guests(id), label: "Guests", style: "secondary" });
        break;
      case "PREFERENCES":
        buttons.push({ customId: SIGNUP_IDS.preferences(id), label: "Preferences", style: "secondary" });
        break;
      case "ADD_BACKUP":
        buttons.push({
          customId: SIGNUP_IDS.backup(id, "add"),
          label: `Also backup ${w.host}`,
          style: "secondary",
        });
        break;
      case "REMOVE_BACKUP":
        buttons.push({
          customId: SIGNUP_IDS.backup(id, "remove"),
          label: `Stop being backup ${w.host}`,
          style: "secondary",
        });
        break;
      case "CANCEL_SIGNUP":
        buttons.push({ customId: SIGNUP_IDS.cancel(id), label: "Cancel signup", style: "danger" });
        break;
      case "MUTE_REMINDERS":
        buttons.push({ customId: SIGNUP_IDS.reminders(id, "off"), label: "Mute reminders", style: "secondary" });
        break;
      case "UNMUTE_REMINDERS":
        buttons.push({ customId: SIGNUP_IDS.reminders(id, "on"), label: "Unmute reminders", style: "secondary" });
        break;
      case "OPTIONAL_DMS_OFF":
        buttons.push({ customId: SIGNUP_IDS.optionalDms(id, "off"), label: "Stop reminder DMs", style: "secondary" });
        break;
      case "OPTIONAL_DMS_ON":
        buttons.push({ customId: SIGNUP_IDS.optionalDms(id, "on"), label: "Allow reminder DMs", style: "secondary" });
        break;
    }
  }
  buttons.push(
    { customId: SIGNUP_IDS.calendar(id), label: "Calendar link", style: "secondary" },
    { customId: SIGNUP_IDS.refresh(id), label: "Refresh", style: "secondary" },
  );
  return chunkButtons(buttons);
}

// ─── P04 personal calendar link ─────────────────────────────────────────────

export type CalendarLinkStatus = { active: boolean; createdAt?: string | null };

export function calendarLinkText(status: CalendarLinkStatus, link?: { url: string; webcalUrl: string }): string {
  const lines = ["**Your calendar link**"];
  if (link) {
    lines.push(
      "Add this link to Google Calendar, Apple Calendar or Outlook as a subscribed calendar (\"From URL\"):",
      `<${link.url}>`,
      `On Apple devices you can open <${link.webcalUrl}> instead.`,
      "",
      "Keep it private: anyone with the link can see the events you signed up for. " +
        "Artemis won't show this link again; make a new one if you lose it.",
    );
  } else if (status.active) {
    lines.push(
      "Your link is on. Artemis can't show it again. If you lost it or shared it by mistake, make a new link; the old one stops working.",
    );
  } else {
    lines.push("Get a link that shows the events you signed up for, in your own calendar app.");
  }
  lines.push(
    "",
    "Calendar apps check the link on their own schedule (often every few hours), so changes are not instant. " +
      "Changes in your calendar app do not change your signup.",
  );
  return lines.join("\n");
}

export function calendarLinkButtons(eventId: string, status: CalendarLinkStatus): ButtonDescriptor[][] {
  const buttons: ButtonDescriptor[] = status.active
    ? [
        { customId: SIGNUP_IDS.calendarNew(eventId), label: "New link", style: "primary" },
        { customId: SIGNUP_IDS.calendarOff(eventId), label: "Turn off", style: "danger" },
      ]
    : [{ customId: SIGNUP_IDS.calendarNew(eventId), label: "Get my link", style: "primary" }];
  buttons.push({ customId: SIGNUP_IDS.refresh(eventId), label: "Back to my signup", style: "secondary" });
  return chunkButtons(buttons);
}

export function cancelConfirmButtons(eventId: string): ButtonDescriptor[][] {
  return [
    [
      { customId: SIGNUP_IDS.cancelConfirm(eventId), label: "Yes, cancel my signup", style: "danger" },
      { customId: SIGNUP_IDS.refresh(eventId), label: "Keep my signup", style: "secondary" },
    ],
  ];
}

export function cancelConfirmText(view: SignupView): string {
  return view.guests.length
    ? `Cancel your signup? Your guests (${view.guests.join(", ")}) will be removed too.`
    : "Cancel your signup?";
}

const SEAT_HELD = new Set(["PROJECTED_SEATED", "CONFIRMED_SEATED", "ASSIGNED"]);
const SEAT_WAITING = new Set(["PROJECTED_WAITLISTED", "CONFIRMED_WAITLISTED", "WAITLISTED"]);

/** Counted participants whose current seating result is a waitlist entry. */
function waitingForSeat(
  assignments: Array<{ eventParticipantId: string; status: string }>,
  participants: Array<{ id?: string }>,
): number {
  const held = new Set(assignments.filter((a) => SEAT_HELD.has(a.status)).map((a) => a.eventParticipantId));
  const waiting = new Set(
    assignments
      .filter((a) => SEAT_WAITING.has(a.status) && !held.has(a.eventParticipantId))
      .map((a) => a.eventParticipantId),
  );
  return participants.filter((p) => p.id && waiting.has(p.id)).length;
}

// ─── Staff "Manage event" card ──────────────────────────────────────────────
//
// A private (ephemeral) card staff open from the post's Apps menu, from their
// own "My signup" panel, or with /event edit. Nothing here is ever put on the
// public post: Discord can't hide a button on a public message from some
// viewers, so an Edit button there would show to every member.

// "mg" ids are buttons and selects on the card; "mgm" ids are its modals.
export const MANAGE_IDS = {
  open: (eventId: string) => `mg:open:${eventId}`,
  home: (eventId: string) => `mg:home:${eventId}`,
  basics: (eventId: string) => `mg:basics:${eventId}`,
  when: (eventId: string) => `mg:when:${eventId}`,
  reminders: (eventId: string) => `mg:remind:${eventId}`,
  updatePost: (eventId: string) => `mg:post:${eventId}`,
  addTable: (eventId: string) => `mg:addtable:${eventId}`,
  pickHost: (eventId: string) => `mg:host:${eventId}`,
  editTable: (eventId: string) => `mg:table:${eventId}`,
  runSeating: (eventId: string) => `mg:run:${eventId}`,
  lockSeating: (eventId: string) => `mg:lock:${eventId}`,
  lockSeatingConfirm: (eventId: string) => `mg:lock-yes:${eventId}`,
  cancelEvent: (eventId: string) => `mg:cancel:${eventId}`,
  cancelEventConfirm: (eventId: string) => `mg:cancel-yes:${eventId}`,
  // The series question carries a short token for the stored, unsaved change.
  seriesThis: (eventId: string, token: string) => `mg:series-this:${eventId}:${token}`,
  seriesFollowing: (eventId: string, token: string) => `mg:series-all:${eventId}:${token}`,
  basicsModal: (eventId: string) => `mgm:basics:${eventId}`,
  whenModal: (eventId: string) => `mgm:when:${eventId}`,
  remindersModal: (eventId: string) => `mgm:remind:${eventId}`,
  newTableModal: (eventId: string, hostDiscordId: string) => `mgm:table-new:${eventId}:${hostDiscordId}`,
  tableModal: (eventId: string, tableId: string) => `mgm:table:${eventId}:${tableId}`,
} as const;

export type ManageAction =
  | "open"
  | "home"
  | "basics"
  | "when"
  | "remind"
  | "post"
  | "addtable"
  | "host"
  | "table"
  | "run"
  | "lock"
  | "lock-yes"
  | "cancel"
  | "cancel-yes"
  | "series-this"
  | "series-all";

const MANAGE_ACTIONS = new Set<string>([
  "open", "home", "basics", "when", "remind", "post", "addtable", "host", "table",
  "run", "lock", "lock-yes", "cancel", "cancel-yes", "series-this", "series-all",
]);
const MANAGE_MODALS = new Set<string>(["basics", "when", "remind", "table-new", "table"]);

export type ManageCustomId =
  | { kind: "component"; action: ManageAction; eventId: string; extra: string | null }
  | { kind: "modal"; action: "basics" | "when" | "remind" | "table-new" | "table"; eventId: string; extra: string | null };

/** Reads a card or modal id; null for anything that isn't the manage card's. */
export function parseManageCustomId(customId: string): ManageCustomId | null {
  const [prefix, action, eventId, extra] = customId.split(":");
  if (!action || !eventId) return null;
  if (prefix === "mg" && MANAGE_ACTIONS.has(action)) {
    return { kind: "component", action: action as ManageAction, eventId, extra: extra ?? null };
  }
  if (prefix === "mgm" && MANAGE_MODALS.has(action)) {
    return { kind: "modal", action: action as "basics", eventId, extra: extra ?? null };
  }
  return null;
}

// Button ids on a public post (current and legacy) that name the event.
const POST_EVENT_ID_PREFIXES = new Set(["join", "me", "host", "rsvp", "guest", "assignment", "dm", "backup_dm", "cancel_rsvp", "prefs"]);

/** The event an Artemis post belongs to, read from its buttons. */
export function eventIdFromPostCustomIds(customIds: Array<string | null | undefined>): string | null {
  for (const id of customIds) {
    if (!id) continue;
    const [prefix, eventId] = id.split(":");
    if (POST_EVENT_ID_PREFIXES.has(prefix) && eventId) return eventId;
  }
  return null;
}

/** Adds the staff-only "Manage event" row to a private panel when there's room. */
export function withManageRow(rows: ButtonDescriptor[][], eventId: string): ButtonDescriptor[][] {
  if (rows.length >= 5) return rows;
  return [...rows, [{ customId: MANAGE_IDS.open(eventId), label: "Manage event", style: "secondary" }]];
}

export type ManageEventInput = {
  id: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  gameSystem: string;
  status: string;
  guildId?: string | null;
  channelId?: string | null;
  messageId?: string | null;
  startAt: Date | string;
  endAt: Date | string;
  seriesId?: string | null;
  assignmentLockedAt?: Date | string | null;
  shortageAlertHoursBefore?: number | null;
  attendeeReminderOffsetsMinutes?: number[] | null;
  attendeeReminderText?: string | null;
  eventType?: EventTypeSettings | null;
  tables?: Array<{
    id: string;
    title: string;
    status: string;
    softCap: number;
    hardCap: number;
    ambassadorProfile?: { discordUserId?: string | null; displayName?: string | null } | null;
  }> | null;
  assignments?: Array<{ status: string }> | null;
  eligibilityRules?: Array<{
    signupRole: string;
    allowedDiscordRoleIds?: string[] | null;
    requiredDiscordRoleIds?: string[] | null;
    deniedDiscordRoleIds?: string[] | null;
    requiresApproval?: boolean | null;
  }> | null;
};

export type LinkDescriptor = { url: string; label: string; style: "link" };
export type CardButton = ButtonDescriptor | LinkDescriptor;

export type ManageCardView = {
  content: string;
  buttonRows: CardButton[][];
  // "Edit a table…" select, shown under the buttons when there are tables.
  tableSelect: { customId: string; placeholder: string; options: Array<{ label: string; description: string; value: string }> } | null;
};

const OPEN_TABLE = (t: { status: string }) => !["CANCELLED", "COMPLETED"].includes(t.status);

export function dashboardEventUrl(webAppUrl: string | null | undefined, eventId: string): string | null {
  if (!webAppUrl) return null;
  return `${webAppUrl.replace(/\/+$/, "")}/events/${encodeURIComponent(eventId)}`;
}

export function manageCardView(
  event: ManageEventInput,
  options: { timeZone: string; webAppUrl?: string | null; notice?: string | null },
): ManageCardView {
  const w = wordingFor(event.eventType, event.gameSystem);
  const id = event.id;
  const cancelled = event.status === "CANCELLED";
  const dashboard = dashboardEventUrl(options.webAppUrl, id);
  const tables = (event.tables ?? []).filter(OPEN_TABLE);
  const seating = w.hostsEnabled && w.seated;
  const posted = Boolean(event.channelId && event.messageId);

  const lines: string[] = [];
  if (options.notice) lines.push(options.notice, "");
  lines.push(`**Manage: ${event.title}**${cancelled ? " (cancelled)" : ""}`, "-# Only you can see this.");

  lines.push("", "**Basics**", `Title: ${event.title}`);
  lines.push(`Description: ${event.description ? truncate(event.description.replace(/\s+/g, " "), 120) : "none"}`);
  lines.push(`Image: ${event.imageUrl ? "set" : "none"}`);

  lines.push(
    "",
    "**When**",
    `${discordTimestamp(event.startAt, "F")} to ${discordTimestamp(event.endAt, "t")} (${describeLocal(event.startAt, event.endAt, options.timeZone)})`,
  );

  lines.push("", "**Post**");
  if (posted && event.guildId) {
    lines.push(`In <#${event.channelId}>: https://discord.com/channels/${event.guildId}/${event.channelId}/${event.messageId}`);
  } else if (posted) {
    lines.push(`In <#${event.channelId}>.`);
  } else {
    lines.push(event.channelId ? `Not posted yet. Will post in <#${event.channelId}>.` : "Not posted yet.");
  }

  if (seating) {
    lines.push("", `**${capitalize(w.groups)} & seats**`);
    if (tables.length === 0) lines.push(`No ${w.groups} yet.`);
    for (const t of tables.slice(0, 10)) {
      const host = t.ambassadorProfile?.discordUserId
        ? `<@${t.ambassadorProfile.discordUserId}>`
        : (t.ambassadorProfile?.displayName ?? `no ${w.host}`);
      lines.push(`• ${t.title}: ${host}, ${seatRange(t.softCap, t.hardCap)}`);
    }
    if (tables.length > 10) lines.push(`…and ${tables.length - 10} more.`);
    lines.push(seatingStatus(event));
  }

  lines.push("", "**Who can sign up**", ...eligibilitySummary(event.eligibilityRules ?? [], w));

  lines.push("", "**Reminders**", ...reminderSummary(event));

  if (event.seriesId) {
    lines.push(
      "",
      "**Series**",
      "Part of a series. When you change the basics, Artemis asks whether later events change too. A new time applies to this event only.",
    );
  }

  const buttonRows: CardButton[][] = [];
  if (!cancelled) {
    const editRow: CardButton[] = [
      { customId: MANAGE_IDS.basics(id), label: "Edit basics", style: "primary" },
      { customId: MANAGE_IDS.when(id), label: "Edit time", style: "primary" },
      { customId: MANAGE_IDS.reminders(id), label: "Edit reminders", style: "secondary" },
    ];
    if (posted) editRow.push({ customId: MANAGE_IDS.updatePost(id), label: "Update post", style: "secondary" });
    buttonRows.push(editRow);

    if (seating) {
      const seatRow: CardButton[] = [
        { customId: MANAGE_IDS.addTable(id), label: `Add a ${w.group}`, style: "success" },
      ];
      if (!event.assignmentLockedAt && tables.length > 0) {
        seatRow.push(
          { customId: MANAGE_IDS.runSeating(id), label: "Run seating", style: "secondary" },
          { customId: MANAGE_IDS.lockSeating(id), label: "Lock seating", style: "secondary" },
        );
      }
      buttonRows.push(seatRow);
    }
  }

  const footer: CardButton[] = [];
  if (dashboard) {
    footer.push({ url: dashboard, label: "Open in dashboard", style: "link" });
    if (!cancelled) footer.push({ url: dashboard, label: "Who can sign up", style: "link" });
  }
  if (!cancelled) footer.push({ customId: MANAGE_IDS.cancelEvent(id), label: "Cancel event", style: "danger" });
  footer.push({ customId: MANAGE_IDS.home(id), label: "Refresh", style: "secondary" });
  buttonRows.push(footer);

  const tableSelect =
    seating && !cancelled && tables.length > 0
      ? {
          customId: MANAGE_IDS.editTable(id),
          placeholder: `Edit a ${w.group}'s name or size…`,
          options: tables.slice(0, 25).map((t) => ({
            label: truncate(t.title, 100),
            description: truncate(`${t.ambassadorProfile?.displayName ?? `No ${w.host}`}, ${seatRange(t.softCap, t.hardCap)}`, 100),
            value: t.id,
          })),
        }
      : null;

  return { content: truncate(lines.join("\n"), 2000), buttonRows, tableSelect };
}

function seatRange(soft: number, hard: number) {
  return soft === hard ? `${hard} seats` : `${soft} to ${hard} seats`;
}

function seatingStatus(event: ManageEventInput): string {
  if (event.assignmentLockedAt) return `Seating locked ${discordTimestamp(event.assignmentLockedAt, "R")}. Players have their seats.`;
  const ran = (event.assignments ?? []).some((a) => a.status.startsWith("PROJECTED"));
  return ran ? "Seating has a draft. Players see seats once you lock it." : "Seating hasn't run yet.";
}

function eligibilitySummary(rules: NonNullable<ManageEventInput["eligibilityRules"]>, w: EventWording): string[] {
  const label = (role: string) =>
    role === "TABLE_DM" ? capitalize(w.hosts) : role === "BACKUP_DM" ? `Backup ${w.hosts}` : capitalize(w.attendees);
  const mentions = (ids: string[] | null | undefined) => (ids ?? []).map((r) => `<@&${r}>`).join(", ");
  const lines: string[] = [];
  for (const rule of rules) {
    const parts: string[] = [];
    if (rule.requiredDiscordRoleIds?.length) parts.push(`must have ${mentions(rule.requiredDiscordRoleIds)}`);
    if (rule.allowedDiscordRoleIds?.length) parts.push(`one of ${mentions(rule.allowedDiscordRoleIds)}`);
    if (rule.deniedDiscordRoleIds?.length) parts.push(`not ${mentions(rule.deniedDiscordRoleIds)}`);
    if (rule.requiresApproval) parts.push("needs approval");
    if (parts.length) lines.push(`${label(rule.signupRole)}: ${parts.join("; ")}`);
  }
  return lines.length ? lines : ["Anyone in the server."];
}

function reminderSummary(event: ManageEventInput): string[] {
  const offsets = event.attendeeReminderOffsetsMinutes ?? [];
  const lines = [offsets.length ? `DM reminders: ${formatReminderOffsets(offsets)} before.` : "DM reminders: none."];
  if (event.attendeeReminderText) lines.push(`Reminder note: ${truncate(event.attendeeReminderText, 100)}`);
  if (event.shortageAlertHoursBefore) lines.push(`Staff alert if short of hosts: ${event.shortageAlertHoursBefore}h before.`);
  return lines;
}

function truncate(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function zonedParts(value: Date | string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    weekday: get("weekday"),
    month: get("month"),
    day: get("day"),
    year: get("year"),
    clock: `${get("hour")}:${get("minute")}${get("dayPeriod").toLowerCase()}`,
  };
}

function describeLocal(startAt: Date | string, endAt: Date | string, timeZone: string) {
  const s = zonedParts(startAt, timeZone);
  const e = zonedParts(endAt, timeZone);
  return `${s.weekday} ${s.month} ${s.day}, ${s.clock} to ${e.clock} ${timeZone}`;
}

/**
 * The "When" modal's starting text, in words the natural-time parser reads
 * back to the same start and length, like "Sat Dec 12 2026 7:00pm for 4h".
 */
export function whenInputText(startAt: Date | string, endAt: Date | string, timeZone: string): string {
  const s = zonedParts(startAt, timeZone);
  const minutes = Math.round((new Date(endAt).getTime() - new Date(startAt).getTime()) / 60_000);
  const length = minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
  return `${s.weekday} ${s.month} ${s.day} ${s.year} ${s.clock} for ${length}`;
}

/** "24h, 2h" style text for reminder offsets in minutes. */
export function formatReminderOffsets(offsets: number[]): string {
  return [...offsets]
    .sort((a, b) => b - a)
    .map((m) => (m % 1440 === 0 ? `${m / 1440}d` : m % 60 === 0 ? `${m / 60}h` : `${m}m`))
    .join(", ");
}

export class ManageInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManageInputError";
  }
}

/**
 * Reads reminder times like "24h, 2h", "1d 90m" or "none". A bare number is
 * hours. Limits match the API's: up to 3, each 30 minutes to 7 days.
 */
export function parseReminderOffsets(text: string): number[] {
  const raw = text.trim().toLowerCase();
  if (!raw || raw === "none" || raw === "off") return [];
  const minutes = raw
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((part) => {
      const match = /^(\d+(?:\.\d+)?)(d|h|m)?$/.exec(part);
      if (!match) throw new ManageInputError(`Artemis couldn't read "${part}". Use times like 24h, 2h or 30m.`);
      const unit = match[2] ?? "h";
      return Math.round(Number(match[1]) * (unit === "d" ? 1440 : unit === "h" ? 60 : 1));
    });
  const unique = [...new Set(minutes)].sort((a, b) => b - a);
  if (unique.length > 3) throw new ManageInputError("Pick at most 3 reminder times.");
  if (unique.some((m) => m < 30 || m > 7 * 1440)) {
    throw new ManageInputError("Each reminder must be between 30 minutes and 7 days before the start.");
  }
  return unique;
}

/** Hours before start for the short-of-hosts staff alert; blank turns it off. */
export function parseShortageHours(text: string): number | null {
  const raw = text.trim().toLowerCase();
  if (!raw || raw === "none" || raw === "off") return null;
  const hours = Number(raw.replace(/h$/, ""));
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
    throw new ManageInputError("The staff alert must be a whole number of hours from 1 to 168, or blank for none.");
  }
  return hours;
}

export type BasicsInput = { title: string; description: string; imageUrl: string };
export type BasicsPatch = { title?: string; description?: string | null; imageUrl?: string | null };

/** Only the basics that changed; blank description or image clears it. */
export function basicsPatch(current: Pick<ManageEventInput, "title" | "description" | "imageUrl">, input: BasicsInput): BasicsPatch {
  const patch: BasicsPatch = {};
  const title = input.title.trim();
  const description = input.description.trim() || null;
  const imageUrl = input.imageUrl.trim() || null;
  if (title && title !== current.title) patch.title = title;
  if (description !== (current.description ?? null)) patch.description = description;
  if (imageUrl !== (current.imageUrl ?? null)) patch.imageUrl = imageUrl;
  return patch;
}

/** Table size from the modal: blank keeps the current value. */
export function tableSizeInput(
  current: { softCap: number; hardCap: number },
  input: { softCap: string; hardCap: string },
): { softCap: number; hardCap: number } {
  const read = (value: string, fallback: number, name: string) => {
    if (!value.trim()) return fallback;
    const n = Number(value.trim());
    if (!Number.isInteger(n) || n < 1 || n > 20) throw new ManageInputError(`${name} must be a whole number from 1 to 20.`);
    return n;
  };
  const softCap = read(input.softCap, current.softCap, "Preferred size");
  const hardCap = read(input.hardCap, Math.max(current.hardCap, softCap), "Maximum size");
  if (hardCap < softCap) throw new ManageInputError("Maximum size must be at least the preferred size.");
  return { softCap, hardCap };
}
