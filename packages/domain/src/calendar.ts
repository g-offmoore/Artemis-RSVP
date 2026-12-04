// P04: iCalendar (RFC 5545) feed output. One-way and pull-based: calendar
// apps poll the feed on their own schedule (often hours), so changes are not
// instant. Times are written in UTC; apps show them in the viewer's zone.

export type IcsEvent = {
  // Stable across edits; a reschedule keeps the same UID.
  uid: string;
  startAt: Date;
  endAt: Date;
  summary: string;
  description?: string | null;
  location?: string | null;
  url?: string | null;
  // Cancelled events stay in the feed so subscribed calendars remove them.
  status: "CONFIRMED" | "TENTATIVE" | "CANCELLED";
  // Increases whenever the entry changes in a way calendar apps should notice.
  sequence: number;
  created: Date;
  lastModified: Date;
};

export const CALENDAR_FEED_WINDOW = {
  // Past events kept so recent cancellations and history still show.
  pastDays: 30,
  futureDays: 180,
} as const;

export function eventUid(eventId: string, scope: "public" | "personal") {
  // Personal entries carry per-person details, so they get their own UID.
  return scope === "public" ? `event-${eventId}@artemis` : `event-${eventId}-me@artemis`;
}

export function buildIcsCalendar(input: { name: string; events: IcsEvent[]; refreshMinutes?: number }): string {
  const refresh = input.refreshMinutes ?? 60;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Artemis//Event Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(input.name)}`,
    `NAME:${escapeText(input.name)}`,
    `REFRESH-INTERVAL;VALUE=DURATION:PT${refresh}M`,
    `X-PUBLISHED-TTL:PT${refresh}M`,
  ];
  for (const event of input.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeText(event.uid)}`,
      // DTSTAMP follows the entry's last change so repeated fetches of an
      // unchanged event are byte-identical.
      `DTSTAMP:${utc(event.lastModified)}`,
      `CREATED:${utc(event.created)}`,
      `LAST-MODIFIED:${utc(event.lastModified)}`,
      `SEQUENCE:${Math.max(0, Math.floor(event.sequence))}`,
      `DTSTART:${utc(event.startAt)}`,
      `DTEND:${utc(event.endAt)}`,
      `SUMMARY:${escapeText(event.summary)}`,
      `STATUS:${event.status}`,
    );
    if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
    if (event.url) lines.push(`URL:${event.url.replace(/[\r\n]/g, "")}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

// TEXT value escaping (RFC 5545 §3.3.11).
export function escapeText(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n")
    // Other control characters are not allowed in TEXT.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
}

// Lines longer than 75 octets are folded with CRLF + space, never splitting a
// UTF-8 character (RFC 5545 §3.1).
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = "";
      currentBytes = 0;
      // Continuation lines start with a space, which counts toward 75.
      limit = 74;
    }
    current += char;
    currentBytes += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function utc(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}
