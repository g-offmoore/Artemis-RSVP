// One way to show times: the server's time zone, with the zone named, so a
// page never mixes UTC and local (live test 2026-12-05).

type When = string | number | Date;

function toDate(value: When) {
  return value instanceof Date ? value : new Date(value);
}

/** "Fri, Dec 11, 6:00 PM EST" */
export function formatDateTime(value: When, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(toDate(value));
}

/** "Fri, Dec 11" */
export function formatDate(value: When, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(toDate(value));
}

/** "6:00 PM" */
export function formatTime(value: When, timeZone: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(toDate(value));
}

/** "EST" */
export function timeZoneAbbr(value: When, timeZone: string) {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
    .formatToParts(toDate(value))
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

/** "Fri, Dec 11 · 6:00 to 10:00 PM EST", or both dates when it runs past midnight. */
export function formatRange(start: When, end: When | null | undefined, timeZone: string) {
  const zone = timeZoneAbbr(start, timeZone);
  const startDate = formatDate(start, timeZone);
  if (!end) return `${startDate} · ${formatTime(start, timeZone)} ${zone}`;
  const endDate = formatDate(end, timeZone);
  const startTime = formatTime(start, timeZone);
  const endTime = formatTime(end, timeZone);
  if (startDate === endDate) {
    const sameHalf = startTime.slice(-2) === endTime.slice(-2);
    return `${startDate} · ${sameHalf ? startTime.slice(0, -3) : startTime} to ${endTime} ${zone}`;
  }
  return `${startDate} ${startTime} to ${endDate} ${endTime} ${zone}`;
}

/** "in 6 days", "in 3 hours", "2 days ago". Coarse on purpose. */
export function relativeTime(value: When, now: When = Date.now()) {
  const diff = toDate(value).getTime() - toDate(now).getTime();
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const [amount, unit] =
    abs >= day ? [Math.round(abs / day), "day"] : abs >= hour ? [Math.round(abs / hour), "hour"] : [Math.max(1, Math.round(abs / minute)), "minute"];
  const text = `${amount} ${unit}${amount === 1 ? "" : "s"}`;
  return diff >= 0 ? `in ${text}` : `${text} ago`;
}
