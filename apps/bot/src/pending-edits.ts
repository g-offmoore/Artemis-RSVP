import { randomBytes } from "node:crypto";

/**
 * Changes waiting on the "Just this event / This and following" question on
 * the Manage event card. The button carries a short token, not the change
 * itself (Discord button ids are capped at 100 characters). Kept in memory:
 * after a bot restart the buttons say the change expired and staff edit again.
 */
export type PendingEdit = {
  eventId: string;
  userId: string;
  patch: Record<string, unknown>;
  expiresAt: number;
};

export const PENDING_EDIT_TTL_MS = 15 * 60 * 1000;

export class PendingEdits {
  private readonly entries = new Map<string, PendingEdit>();

  constructor(private readonly ttlMs = PENDING_EDIT_TTL_MS) {}

  put(edit: Omit<PendingEdit, "expiresAt">, now = Date.now()): string {
    this.prune(now);
    const token = randomBytes(6).toString("base64url");
    this.entries.set(token, { ...edit, expiresAt: now + this.ttlMs });
    return token;
  }

  /**
   * The change, once: only for the person who made it and the same event, and
   * only before it expires. Anything else returns null and keeps nothing.
   */
  take(token: string, match: { eventId: string; userId: string }, now = Date.now()): PendingEdit | null {
    const entry = this.entries.get(token);
    if (!entry) return null;
    if (entry.userId !== match.userId || entry.eventId !== match.eventId) return null;
    this.entries.delete(token);
    return entry.expiresAt > now ? entry : null;
  }

  get size() {
    return this.entries.size;
  }

  private prune(now: number) {
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token);
    }
  }
}
