// P07: the pinned weekly digest. One Discord message per configured channel
// lists this week's published events, built from the same public projection
// as each event's own post (eventPostView), so it never shows private
// shortage logic or who signed up.

import { eventPostView, type EventPostInput } from "./signup-view.js";

// Discord limits: 10 embeds a message, 4096 characters an embed description,
// 6000 characters across all embeds. Stay under them with room to spare.
export const DIGEST_LIMITS = { maxEmbeds: 10, maxDescription: 4000, maxTotal: 5800 } as const;

export type DigestEventInput = EventPostInput & {
  guildId: string;
  channelId: string;
  messageId?: string | null;
};

export type DigestMessage = {
  content: string;
  embeds: Array<{ title: string; description: string }>;
  allowed_mentions: { parse: [] };
};

const DAY_MS = 24 * 60 * 60 * 1000;

// The guild-local week that contains `now`: Monday 00:00 to the next Monday 00:00.
export function digestWeekWindow(now: Date, timeZone: string): { start: Date; end: Date } {
  const local = localParts(now, timeZone);
  // 0 = Monday ... 6 = Sunday
  const weekday = (new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(local.year, local.month - 1, local.day - weekday));
  const nextMonday = new Date(monday.getTime() + 7 * DAY_MS);
  return { start: localMidnight(monday, timeZone), end: localMidnight(nextMonday, timeZone) };
}

export function weeklyDigestMessage(input: {
  events: DigestEventInput[];
  window: { start: Date; end: Date };
  timeZone: string;
}): DigestMessage {
  const events = input.events
    .filter((e) => e.messageId && e.status !== "DRAFT")
    .filter((e) => new Date(e.startAt) >= input.window.start && new Date(e.startAt) < input.window.end)
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

  const startTs = Math.floor(input.window.start.getTime() / 1000);
  const content = `**This week** (week of <t:${startTs}:D>)`;
  if (events.length === 0) {
    return {
      content,
      embeds: [{ title: "No events this week", description: "New events show up here when they're posted." }],
      allowed_mentions: { parse: [] },
    };
  }

  // Group by guild-local day.
  const days = new Map<string, string[]>();
  for (const event of events) {
    const day = dayHeading(new Date(event.startAt), input.timeZone);
    const lines = days.get(day) ?? [];
    lines.push(eventLine(event));
    days.set(day, lines);
  }

  const embeds: DigestMessage["embeds"] = [];
  let total = content.length;
  let left = events.length;
  for (const [day, lines] of days) {
    if (embeds.length >= DIGEST_LIMITS.maxEmbeds - 1) break;
    let description = "";
    for (const line of lines) {
      const next = description ? `${description}\n${line}` : line;
      if (next.length > DIGEST_LIMITS.maxDescription || total + day.length + next.length > DIGEST_LIMITS.maxTotal) break;
      description = next;
      left--;
    }
    if (!description) break;
    embeds.push({ title: day, description });
    total += day.length + description.length;
  }
  if (left > 0) {
    embeds.push({ title: "More", description: `…and ${left} more this week. See the event channel or calendar.` });
  }
  return { content, embeds, allowed_mentions: { parse: [] } };
}

function eventLine(event: DigestEventInput) {
  const view = eventPostView(event);
  const field = (name: string) => view.embed.fields.find((f) => f.name === name)?.value;
  const startTs = Math.floor(new Date(event.startAt).getTime() / 1000);
  const url = `https://discord.com/channels/${event.guildId}/${event.channelId}/${event.messageId}`;
  const title = plainTitle(event.title);
  const parts = [`<t:${startTs}:t>`];
  const spots = field("Spots") ?? field("Seats");
  if (spots) parts.push(spots);
  const status = field("Status");
  if (status) parts.push(status);
  const name = event.status === "CANCELLED" ? `~~${title}~~` : `[${title}](${url})`;
  return `**${name}** · ${parts.join(" · ")}`;
}

// Titles are staff-written. Keep them from breaking the link markup.
function plainTitle(title: string) {
  return title.replace(/[[\]()]/g, "").replace(/\s+/g, " ").trim().slice(0, 100) || "Event";
}

function dayHeading(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "short", day: "numeric" }).format(date);
}

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { year: get("year"), month: get("month"), day: get("day") };
}

// 00:00 on the given UTC calendar date, in the time zone.
function localMidnight(utcDate: Date, timeZone: string): Date {
  const guess = Date.UTC(utcDate.getUTCFullYear(), utcDate.getUTCMonth(), utcDate.getUTCDate());
  // Shift by the zone's offset at that moment; repeat once for DST edges.
  let result = guess - offsetMs(new Date(guess), timeZone);
  result = guess - offsetMs(new Date(result), timeZone);
  return new Date(result);
}

function offsetMs(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}
