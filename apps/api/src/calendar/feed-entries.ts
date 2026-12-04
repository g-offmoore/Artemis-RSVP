import { eventUid, type IcsEvent } from "@artemis/domain";

// P04: turns database rows into calendar entries. Only the fields listed in
// these input types reach a feed, so guest names, preferences, audit data and
// projected seating cannot leak by accident.

export type FeedEventRow = {
  id: string;
  guildId: string;
  channelId: string;
  messageId: string | null;
  title: string;
  description: string | null;
  gameSystem: string;
  status: string;
  startAt: Date;
  endAt: Date;
  calendarSequence: number;
  createdAt: Date;
  updatedAt: Date;
};

export type PersonalFeedRow = {
  event: FeedEventRow & { assignmentLockedAt: Date | null };
  rsvp: { status: string; signupVersion: number; updatedAt: Date } | null;
  // Title of a table this person runs, if any is still active.
  hostedTableTitle: string | null;
  // This person's own seat. Only passed in once seating is released.
  releasedSeat: { status: string; tableTitle: string | null; updatedAt: Date } | null;
};

const SEATED = new Set(["CONFIRMED_SEATED", "ASSIGNED"]);
const WAITLIST = new Set(["CONFIRMED_WAITLISTED", "WAITLISTED"]);

export function discordMessageUrl(event: Pick<FeedEventRow, "guildId" | "channelId" | "messageId">) {
  return event.messageId
    ? `https://discord.com/channels/${event.guildId}/${event.channelId}/${event.messageId}`
    : null;
}

export function publicFeedEntry(event: FeedEventRow): IcsEvent {
  const url = discordMessageUrl(event);
  return {
    uid: eventUid(event.id, "public"),
    startAt: event.startAt,
    endAt: event.endAt,
    summary: event.title,
    description: joinLines([`Game: ${event.gameSystem}`, event.description, url ? `Sign up: ${url}` : null]),
    url,
    status: event.status === "CANCELLED" ? "CANCELLED" : "CONFIRMED",
    sequence: event.calendarSequence,
    created: event.createdAt,
    lastModified: event.updatedAt,
  };
}

export function personalFeedEntry(row: PersonalFeedRow): IcsEvent {
  const { event, rsvp, hostedTableTitle } = row;
  const url = discordMessageUrl(event);
  const signupActive = rsvp?.status === "GOING" || rsvp?.status === "WAITLISTED";
  const hosting = Boolean(hostedTableTitle);
  // Seats are only shown once released, even if a caller passes one early.
  const seat = event.assignmentLockedAt ? row.releasedSeat : null;
  const seated = Boolean(seat && SEATED.has(seat.status));
  const waitlisted = !hosting && (rsvp?.status === "WAITLISTED" || Boolean(seat && WAITLIST.has(seat.status)));

  let status: IcsEvent["status"] = "CONFIRMED";
  if (event.status === "CANCELLED" || (!signupActive && !hosting)) status = "CANCELLED";
  else if (waitlisted) status = "TENTATIVE";

  let yourPart: string;
  if (hosting) yourPart = `You're running: ${hostedTableTitle}`;
  else if (!signupActive) yourPart = "You're no longer signed up.";
  else if (seated) yourPart = `Your table: ${seat?.tableTitle ?? "assigned"}`;
  else if (waitlisted) yourPart = "You're on the waitlist.";
  else yourPart = "Tables are posted closer to the start.";

  // Each part only ever increases, so the sum does too: a re-signup raises
  // signupVersion by one (+3), which outweighs the cancel flag (-1) and an
  // unreleased seat (-1).
  const inactive = signupActive || hosting ? 0 : 1;
  const sequence =
    event.calendarSequence + 3 * Math.max(0, (rsvp?.signupVersion ?? 1) - 1) + inactive + (seat ? 1 : 0);

  const changes = [event.updatedAt, rsvp?.updatedAt, seat?.updatedAt, event.assignmentLockedAt ?? undefined]
    .filter((d): d is Date => d instanceof Date)
    .map((d) => d.getTime());

  return {
    uid: eventUid(event.id, "personal"),
    startAt: event.startAt,
    endAt: event.endAt,
    summary: waitlisted && status !== "CANCELLED" ? `${event.title} (waitlist)` : event.title,
    description: joinLines([yourPart, `Game: ${event.gameSystem}`, event.description, url ? `Event post: ${url}` : null]),
    url,
    status,
    sequence,
    created: event.createdAt,
    lastModified: new Date(Math.max(...changes)),
  };
}

function joinLines(lines: Array<string | null | undefined>) {
  return lines.filter((line): line is string => Boolean(line && line.trim())).join("\n\n");
}
