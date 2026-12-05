import { AsyncLocalStorage } from "node:async_hooks";
import type { SignupView } from "@artemis/domain";
import { BotConfig } from "./config.js";

/**
 * Carries the Discord guild id for the interaction currently being handled, so every
 * ArtemisApi call made while processing it is automatically scoped to the right guild
 * without threading guildId through every handler function signature. Set once at the
 * top of interactionCreate dispatch (see main.ts) via withGuildContext.
 */
const guildContext = new AsyncLocalStorage<string>();

export function withGuildContext<T>(guildId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
  if (!guildId) return fn();
  return guildContext.run(guildId, fn);
}

export class ArtemisApiError extends Error {
  constructor(
    readonly status: number,
    readonly responseBody: string,
  ) {
    super(`API ${status}: ${responseBody.slice(0, 500)}`);
    this.name = "ArtemisApiError";
  }
}

export class ArtemisApi {
  constructor(private readonly config: BotConfig) {}

  async getEvents(guildId: string) {
    return this.request(
      `/api/v1/events?guildId=${encodeURIComponent(guildId)}`,
    );
  }

  async getEvent(id: string) {
    return this.request(`/api/v1/events/${id}`);
  }

  async createEvent(payload: Record<string, unknown>) {
    return this.request("/api/v1/events", { method: "POST", body: payload });
  }

  async cancelEvent(id: string, actorDiscordId: string) {
    return this.request(`/api/v1/events/${id}`, {
      method: "DELETE",
      body: { actorDiscordId },
    });
  }

  /** P01: the actor's own signup panel view (no other participants' data). */
  async getMySignup(eventId: string, discordUserId: string): Promise<SignupView> {
    return this.request(`/api/v1/events/${eventId}/signup/me`, {
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  /** P02: the actor's own reminder choices; returns the refreshed panel view. */
  async updateMyNotifications(
    eventId: string,
    discordUserId: string,
    body: { eventMuted?: boolean; optionalDms?: boolean },
  ): Promise<SignupView> {
    return this.request(`/api/v1/events/${eventId}/signup/me/notifications`, {
      method: "PATCH",
      body,
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  /** P04: whether the actor has a personal calendar link (never the link itself). */
  async getCalendarLinkStatus(guildId: string, discordUserId: string): Promise<{ active: boolean; createdAt: string | null }> {
    return this.request(`/api/v1/calendar-feeds/personal?guildId=${encodeURIComponent(guildId)}`, {
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  /** P04: make a new personal calendar link; any older link stops working. */
  async createCalendarLink(guildId: string, discordUserId: string): Promise<{ url: string; webcalUrl: string }> {
    return this.request("/api/v1/calendar-feeds/personal", {
      method: "POST",
      body: { guildId },
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  async revokeCalendarLink(guildId: string, discordUserId: string): Promise<{ revoked: boolean }> {
    return this.request(`/api/v1/calendar-feeds/personal?guildId=${encodeURIComponent(guildId)}`, {
      method: "DELETE",
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  /** P03: store a previewed event; nothing is created until confirmed. */
  async createDraft(body: { actorDiscordId: string; event: Record<string, unknown> }): Promise<{
    id: string;
    expiresAt: string;
  }> {
    return this.request("/api/v1/event-drafts", { method: "POST", body });
  }

  async confirmDraft(draftId: string, discordUserId: string): Promise<{ eventId: string; alreadyConfirmed: boolean }> {
    return this.request(`/api/v1/event-drafts/${encodeURIComponent(draftId)}/confirm`, {
      method: "POST",
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  async discardDraft(draftId: string, discordUserId: string) {
    return this.request(`/api/v1/event-drafts/${encodeURIComponent(draftId)}`, {
      method: "DELETE",
      headers: { "x-artemis-actor-id": discordUserId },
    });
  }

  /** Canonical publish: creates or updates the public post and stores its ID. */
  async publishEvent(eventId: string, actorDiscordId: string) {
    return this.request(`/api/v1/events/${eventId}/publish`, {
      method: "POST",
      body: { actorDiscordId },
    });
  }

  async rsvp(eventId: string, payload: Record<string, unknown>) {
    return this.request(`/api/v1/events/${eventId}/rsvps`, {
      method: "POST",
      body: payload,
    });
  }

  async cancelRsvp(eventId: string, discordUserId: string) {
    return this.request(`/api/v1/events/${eventId}/rsvps/${encodeURIComponent(discordUserId)}`, {
      method: "DELETE",
    });
  }

  async updateGuests(
    eventId: string,
    discordUserId: string,
    guests: Array<{ displayName: string; discordUserId?: string }>,
  ) {
    return this.request(
      `/api/v1/events/${eventId}/rsvps/${discordUserId}/guests`,
      {
        method: "PATCH",
        body: { guests },
      },
    );
  }

  async createTable(eventId: string, payload: Record<string, unknown>) {
    return this.request(`/api/v1/events/${eventId}/tables`, {
      method: "POST",
      body: payload,
    });
  }

  /** Staff edit from the Manage event card; the API refreshes a posted post. */
  async updateEvent(eventId: string, body: Record<string, unknown> & { actorDiscordId: string }) {
    return this.request(`/api/v1/events/${eventId}`, { method: "PATCH", body });
  }

  async updateTable(
    eventId: string,
    tableId: string,
    body: { actorDiscordId: string; title?: string; softCap?: number; hardCap?: number },
  ) {
    return this.request(`/api/v1/events/${eventId}/tables/${encodeURIComponent(tableId)}`, {
      method: "PATCH",
      body,
    });
  }

  async lockAssignments(eventId: string, actorDiscordId: string) {
    return this.request(`/api/v1/events/${eventId}/assignments/lock`, {
      method: "POST",
      body: { actorDiscordId, reason: "Locked from Discord" },
    });
  }

  async runAssignments(eventId: string, actorDiscordId: string) {
    return this.request(`/api/v1/events/${eventId}/assignments/run`, {
      method: "POST",
      body: { actorDiscordId },
    });
  }

  // Q03: answer a waitlist seat offer from its DM.
  async answerWaitlistOffer(offerId: string, answer: "claim" | "decline", discordUserId: string) {
    return this.request(`/api/v1/waitlist-offers/${encodeURIComponent(offerId)}/${answer}`, {
      method: "POST",
      body: { discordUserId },
    });
  }

  async backupDmAction(
    eventId: string,
    payload: { actorDiscordId: string; participantId: string; action: "pull" | "release" | "decline"; reason?: string },
  ) {
    return this.request(`/api/v1/events/${eventId}/backup-dm/action`, {
      method: "POST",
      body: payload,
    });
  }

  async setPreference(
    eventId: string,
    payload: { userId: string; preferenceType: string; targetUserId?: string; strength?: string },
  ) {
    return this.request(`/api/v1/events/${eventId}/preferences`, {
      method: "POST",
      body: payload,
    });
  }

  async getGuildSettings(guildId: string) {
    return this.request(
      `/api/v1/guild-settings?guildId=${encodeURIComponent(guildId)}`,
    );
  }

  async updateGuildSettings(guildId: string, patch: Record<string, unknown>) {
    return this.request(
      `/api/v1/guild-settings/${encodeURIComponent(guildId)}`,
      { method: "PATCH", body: patch },
    );
  }

  /** Onboard a newly-joined guild: ensures a GuildSettings row exists. */
  async onboardGuild(guildId: string) {
    return this.request(`/api/v1/guilds/${encodeURIComponent(guildId)}/onboard`, {
      method: "POST",
    });
  }

  private async request(
    path: string,
    options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) {
    const currentGuildId = guildContext.getStore();
    const response = await fetch(`${this.config.API_URL}${path}`, {
      method: options.method ?? "GET",
      headers: {
        // Only with a body: Fastify rejects an empty body sent as JSON, which
        // broke every body-less POST/DELETE (onboarding, draft confirm, cancel).
        ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
        ...(this.config.INTERNAL_API_TOKEN
          ? { "x-artemis-token": this.config.INTERNAL_API_TOKEN }
          : {}),
        ...(currentGuildId ? { "x-artemis-guild-id": currentGuildId } : {}),
        ...options.headers,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    if (!response.ok) {
      const text = await response.text();
      throw new ArtemisApiError(response.status, text);
    }

    return response.json();
  }
}
