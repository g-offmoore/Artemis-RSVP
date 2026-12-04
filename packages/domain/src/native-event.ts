// Q04: what an Artemis event should look like as a Discord scheduled event.
// Artemis is the source of truth. The Discord event is a calendar mirror that
// links back to the post; "Interested" there is not a signup.

export const NATIVE_EVENT_HORIZON_DAYS = 30;

// Discord scheduled event status values.
export const NATIVE_STATUS = { SCHEDULED: 1, ACTIVE: 2, COMPLETED: 3, CANCELED: 4 } as const;
export type NativeStatusName = keyof typeof NATIVE_STATUS;

export type NativeEventSource = {
  guildId: string;
  channelId: string;
  messageId: string | null;
  title: string;
  description: string | null;
  status: string;
  startAt: Date;
  endAt: Date;
};

export type NativeEventPayload = {
  name: string;
  description: string;
  scheduled_start_time: string;
  scheduled_end_time: string;
  privacy_level: 2;
  entity_type: 3;
  entity_metadata: { location: string };
};

export type NativeEventDesired =
  | { state: "NONE" }
  // mayCreate: false means keep an existing Discord event current but do not
  // create one yet (not posted, or further out than the horizon).
  | { state: "SCHEDULED"; payload: NativeEventPayload; mayCreate: boolean }
  | { state: "ACTIVE" | "COMPLETED" | "CANCELED" };

const SIGNUP_NOTE = "Sign up on the event post. Marking Interested here does not save a seat.";

function clip(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function nativeEventPayload(e: NativeEventSource): NativeEventPayload {
  const link = e.messageId ? `https://discord.com/channels/${e.guildId}/${e.channelId}/${e.messageId}` : "Discord";
  const about = (e.description ?? "").trim();
  return {
    name: clip(e.title.trim() || "Event", 100),
    description: clip(about ? `${about}\n\n${SIGNUP_NOTE}` : SIGNUP_NOTE, 1000),
    scheduled_start_time: e.startAt.toISOString(),
    scheduled_end_time: e.endAt.toISOString(),
    privacy_level: 2,
    entity_type: 3,
    entity_metadata: { location: clip(link, 100) },
  };
}

/**
 * The state the Discord event should be in now. Drafts are never mirrored.
 * Unposted events and events further out than the horizon are not created
 * yet (Discord caps how many scheduled events a server can have).
 */
export function nativeEventDesired(e: NativeEventSource, now: Date): NativeEventDesired {
  if (e.status === "DRAFT") return { state: "NONE" };
  if (e.status === "CANCELLED") return { state: "CANCELED" };
  if (e.status === "COMPLETED" || e.endAt <= now) return { state: "COMPLETED" };
  if (e.startAt <= now) return { state: "ACTIVE" };
  const withinHorizon = e.startAt.getTime() - now.getTime() <= NATIVE_EVENT_HORIZON_DAYS * 86_400_000;
  return { state: "SCHEDULED", payload: nativeEventPayload(e), mayCreate: Boolean(e.messageId) && withinHorizon };
}
