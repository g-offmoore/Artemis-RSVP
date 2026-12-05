// Plain-language labels for the API's enum values. People read these; the
// raw names (SCHEDULED, PROJECTED_WAITLISTED) never reach the page.

export type Tone = "ok" | "warn" | "danger" | "info" | "neutral";

export type StatusLabel = { label: string; tone: Tone };

const EVENT_STATUS: Record<string, StatusLabel> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  SCHEDULED: { label: "Scheduled", tone: "info" },
  SIGNUP_OPEN: { label: "Signups open", tone: "ok" },
  SIGNUP_CLOSED: { label: "Signups closed", tone: "info" },
  LOCKED: { label: "Seating locked", tone: "info" },
  IN_PROGRESS: { label: "Happening now", tone: "ok" },
  COMPLETED: { label: "Finished", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
  ARCHIVED: { label: "Archived", tone: "neutral" },
};

/**
 * An event's status as staff think about it. A scheduled event with no Discord
 * post (for example one a series generated) is not live yet, so it says so.
 */
export function eventStatusLabel(event: { status: string; messageId?: string | null }): StatusLabel {
  if ((event.status === "SCHEDULED" || event.status === "SIGNUP_OPEN") && !event.messageId) {
    return { label: "Not posted yet", tone: "warn" };
  }
  if (event.status === "SCHEDULED" && event.messageId) return { label: "Posted", tone: "ok" };
  return EVENT_STATUS[event.status] ?? { label: humanize(event.status), tone: "neutral" };
}

const ASSIGNMENT: Record<string, string> = {
  ASSIGNED: "Seated",
  WAITLISTED: "Waitlist",
  UNASSIGNED: "Not seated",
  REMOVED: "Removed",
  MOVED: "Moved",
  PROJECTED_SEATED: "Seated (projected)",
  PROJECTED_WAITLISTED: "Waitlist (projected)",
  CONFIRMED_SEATED: "Seated",
  CONFIRMED_DM: "Hosting",
  CONFIRMED_WAITLISTED: "Waitlist",
  CANCELLED: "Cancelled",
};

const TABLE_STATUS: Record<string, StatusLabel> = {
  OPEN: { label: "Open", tone: "info" },
  FULL: { label: "Full", tone: "ok" },
  LOCKED: { label: "Locked", tone: "info" },
  CANCELLED: { label: "Cancelled", tone: "danger" },
  COMPLETED: { label: "Finished", tone: "neutral" },
};

const MESSAGE_TYPE: Record<string, string> = {
  PRE_EVENT: "Before the event",
  POST_EVENT: "After the event",
  PREFLIGHT: "Pre-event check",
  REMINDER: "Reminder",
  CUSTOM: "Custom message",
  ASSIGNMENT_LOCK: "Seating locked",
  BACKUP_DM_FOLLOW_UP: "Backup host follow-up",
  ASSIGNMENT_SEATED: "You're seated",
  ASSIGNMENT_WAITLISTED: "You're on the waitlist",
  RSVP_CONFIRMATION: "Signup confirmation",
  ATTENDEE_REMINDER: "Attendee reminder",
  ROSTER_DM: "Roster to host",
};

const JOB_STATUS: Record<string, StatusLabel> = {
  PENDING: { label: "Scheduled", tone: "info" },
  PROCESSING: { label: "Sending", tone: "info" },
  SENT: { label: "Sent", tone: "ok" },
  FAILED: { label: "Failed", tone: "danger" },
  SKIPPED: { label: "Skipped", tone: "neutral" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

const CONFIRMATION: Record<string, StatusLabel> = {
  PENDING: { label: "Not confirmed", tone: "neutral" },
  CONFIRMED: { label: "Confirmed", tone: "ok" },
  ATTENDED: { label: "Attended", tone: "ok" },
  NO_SHOW: { label: "No-show", tone: "danger" },
  WALK_IN: { label: "Walk-in", tone: "info" },
  EXCUSED: { label: "Excused", tone: "neutral" },
  UNKNOWN: { label: "Unknown", tone: "neutral" },
};

const SPLIT_POLICY: Record<string, string> = {
  DO_NOT_SPLIT: "Keep together",
  SPLIT_IF_NEEDED: "Split if needed",
  ORGANIZER_DECIDES: "Organizer decides",
  KEEP_TOGETHER: "Keep together",
};

const PREFERENCE: Record<string, string> = {
  PREFER_DM: "Wants to play with host",
  AVOID_DM: "Avoid host",
  PREFER_PLAYER: "Wants to sit with",
  AVOID_PLAYER: "Avoid sitting with",
  NOTE: "Note",
};

export const assignmentLabel = (status: string) => ASSIGNMENT[status] ?? humanize(status);
export const tableStatusLabel = (status: string) =>
  TABLE_STATUS[status] ?? { label: humanize(status), tone: "neutral" as Tone };
export const messageTypeLabel = (type: string) => MESSAGE_TYPE[type] ?? humanize(type);
export const jobStatusLabel = (status: string) =>
  JOB_STATUS[status] ?? { label: humanize(status), tone: "neutral" as Tone };
export const confirmationLabel = (status: string) =>
  CONFIRMATION[status] ?? { label: humanize(status), tone: "neutral" as Tone };
export const splitPolicyLabel = (policy: string) => SPLIT_POLICY[policy] ?? humanize(policy);
export const preferenceLabel = (type: string) => PREFERENCE[type] ?? humanize(type);

/** Audit actions like EVENT_PUBLISHED read as "Event published". */
export function auditActionLabel(action: string) {
  return humanize(action);
}

/** NORMAL -> Normal, SIGNUP_OPEN -> Signup open. Fallback for values with no hand-written label. */
export function humanize(value: string | null | undefined) {
  if (!value) return "";
  const words = value.toLowerCase().split(/[_\s]+/).filter(Boolean);
  if (words.length === 0) return "";
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
