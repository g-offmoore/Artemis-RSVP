// K01: event kinds. A kind is a preset: the words an event uses for the people
// who come, the people who run things, and the groups they sit in, plus the
// switch defaults that suit that kind of event. Wording comes from the event
// type, never from the free-text game name, except for the TTRPG preset where
// D&D keeps its existing words (DM, Normal/Heroic).

export const EVENT_KINDS = ["TTRPG", "GAME_NIGHT", "TOURNAMENT", "CLASS", "RSVP"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export type EventSwitches = {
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

type Labels = { attendee: string; host: string; group: string };

type KindPreset = {
  name: string;
  description: string;
  defaultGameSystem: string;
  labels: Labels;
  switches: EventSwitches;
};

const ALL_ON: EventSwitches = {
  requiresRsvp: true,
  allowsGuests: true,
  maxGuestsPerRsvp: 3,
  requiresAmbassadors: true,
  requiresTableAssignment: true,
  usesPlayerCategories: true,
  createsTemporaryRoles: true,
  requiresAttendanceConfirmation: true,
  sendsFeedbackPrompts: true,
  usesWaitlist: true,
  allowsNameOnlyWalkIns: true,
};

export const EVENT_KIND_PRESETS: Record<EventKind, KindPreset> = {
  TTRPG: {
    name: "Tabletop RPG session",
    description: "Hosts run tables and players are seated at them.",
    defaultGameSystem: "D&D",
    labels: { attendee: "Player", host: "GM", group: "table" },
    switches: ALL_ON,
  },
  GAME_NIGHT: {
    name: "Game night",
    description: "Board or card games. Optional hosts, no seating.",
    defaultGameSystem: "Board games",
    labels: { attendee: "Player", host: "Host", group: "table" },
    switches: {
      ...ALL_ON,
      requiresAmbassadors: false,
      requiresTableAssignment: false,
      usesPlayerCategories: false,
      sendsFeedbackPrompts: false,
    },
  },
  TOURNAMENT: {
    name: "Tournament",
    description: "Players register for a capped bracket or pod.",
    defaultGameSystem: "Tournament",
    labels: { attendee: "Player", host: "Judge", group: "pod" },
    switches: {
      ...ALL_ON,
      allowsGuests: false,
      maxGuestsPerRsvp: 0,
      requiresAmbassadors: false,
      requiresTableAssignment: false,
      usesPlayerCategories: false,
      allowsNameOnlyWalkIns: false,
    },
  },
  CLASS: {
    name: "Class or workshop",
    description: "An instructor and a capped list of attendees.",
    defaultGameSystem: "Workshop",
    labels: { attendee: "Attendee", host: "Instructor", group: "group" },
    switches: {
      ...ALL_ON,
      allowsGuests: false,
      maxGuestsPerRsvp: 0,
      requiresAmbassadors: false,
      requiresTableAssignment: false,
      usesPlayerCategories: false,
    },
  },
  RSVP: {
    name: "Simple RSVP",
    description: "People say they're coming. Nothing else.",
    defaultGameSystem: "Event",
    labels: { attendee: "Attendee", host: "Host", group: "group" },
    switches: {
      ...ALL_ON,
      requiresAmbassadors: false,
      requiresTableAssignment: false,
      usesPlayerCategories: false,
      createsTemporaryRoles: false,
      requiresAttendanceConfirmation: false,
      sendsFeedbackPrompts: false,
    },
  },
};

export function isEventKind(value: unknown): value is EventKind {
  return typeof value === "string" && (EVENT_KINDS as readonly string[]).includes(value);
}

export function eventKindPreset(kind: unknown): KindPreset {
  return EVENT_KIND_PRESETS[isEventKind(kind) ? kind : "TTRPG"];
}

// What the wording and controls need to know about an event's type. Every
// field is optional so rows from before K01 (and callers that only know the
// game name) fall back to the TTRPG preset with today's words.
export type EventTypeSettings = Partial<EventSwitches> & {
  kind?: string | null;
  attendeeLabel?: string | null;
  hostLabel?: string | null;
  groupLabel?: string | null;
};

export type EventWording = {
  kind: EventKind;
  attendee: string;
  attendees: string;
  host: string;
  hosts: string;
  group: string;
  groups: string;
  // Normal/Heroic signup categories are a D&D Adventurers League idea, so
  // they only show for TTRPG events playing D&D with categories on.
  usesCategories: boolean;
  // Hosts sign up to run a group (a table, pod...).
  hostsEnabled: boolean;
  // Attendees are seated at groups by the assignment run.
  seated: boolean;
  takesSignups: boolean;
};

export function isDnd(gameSystem?: string | null) {
  const value = gameSystem?.trim().toLowerCase() ?? "";
  return value === "d&d" || value === "dnd" || value.includes("dungeons");
}

export function eventWording(settings: EventTypeSettings | null | undefined, gameSystem?: string | null): EventWording {
  const kind: EventKind = isEventKind(settings?.kind) ? settings.kind : "TTRPG";
  const preset = EVENT_KIND_PRESETS[kind];
  const switches = { ...preset.switches, ...definedOnly(settings) };

  // D&D says DM. Rows from before K01 that used other words ("Ambassador",
  // "Attendees") carry them as labels from the K01 backfill.
  const labels = kind === "TTRPG" && isDnd(gameSystem) ? { ...preset.labels, host: "DM" } : preset.labels;
  const attendee = label(settings?.attendeeLabel, labels.attendee);
  const host = label(settings?.hostLabel, labels.host);
  const group = label(settings?.groupLabel, labels.group);

  return {
    kind,
    attendee: attendee.singular,
    attendees: attendee.plural,
    host: host.singular,
    hosts: host.plural,
    group: group.singular,
    groups: group.plural,
    usesCategories: kind === "TTRPG" && switches.usesPlayerCategories && isDnd(gameSystem),
    hostsEnabled: switches.requiresAmbassadors,
    seated: switches.requiresTableAssignment,
    takesSignups: switches.requiresRsvp,
  };
}

// Labels may be written "singular/plural" for irregular plurals ("Person/People").
function label(custom: string | null | undefined, fallback: string) {
  const value = custom?.trim() || fallback;
  const [singular, plural] = value.split("/").map((part) => part.trim());
  return { singular, plural: plural || pluralize(singular) };
}

function pluralize(word: string) {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

function definedOnly(settings: EventTypeSettings | null | undefined): Partial<EventSwitches> {
  const out: Partial<EventSwitches> = {};
  if (!settings) return out;
  for (const key of Object.keys(ALL_ON) as Array<keyof EventSwitches>) {
    const value = settings[key];
    if (value !== undefined && value !== null) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

export function capitalize(word: string) {
  return word ? word[0].toUpperCase() + word.slice(1) : word;
}
