"use client";

import { useActionState, useEffect, useState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { WeeklyDigestSummary } from "../../src/lib/artemis-api";
import {
  ActionState,
  createWeeklyDigestAction,
  refreshWeeklyDigestAction,
  removeWeeklyDigestAction,
} from "../actions";
import { relativeTime } from "../../src/lib/format";

const emptyState: ActionState = { ok: false, message: "" };

// P07: a pinned message per channel that lists this week's events and
// updates itself as events and signups change.
export function WeeklyDigests({
  guildId,
  digests,
  canEdit,
}: {
  guildId: string;
  digests: WeeklyDigestSummary[];
  canEdit: boolean;
}) {
  const [addState, addAction, addPending] = useActionState(createWeeklyDigestAction, emptyState);
  const [channels, setChannels] = useState<Array<{ id: string; name: string }> | null>(null);
  useEffect(() => {
    fetch(`/api/guilds/${encodeURIComponent(guildId)}/channels`)
      .then((r) => (r.ok ? r.json() : []))
      .then(setChannels)
      .catch(() => setChannels([]));
  }, [guildId]);
  const channelName = (id: string) => channels?.find((c) => c.id === id)?.name;

  return (
    <section id="digest" className="section-panel" aria-labelledby="digest-heading">
      <div className="section-heading">
        <div>
          <h2 id="digest-heading">Weekly digest</h2>
          <p className="muted">
            A pinned message that lists this week&apos;s events (Monday to Sunday, in the server&apos;s time zone) and
            updates itself. Artemis needs permission to send messages and pin them in the channel.
          </p>
        </div>
      </div>

      {digests.length === 0 ? <p className="muted">No weekly digest yet.</p> : null}
      {digests.map((d) => (
        <DigestRow key={d.id} guildId={guildId} digest={d} canEdit={canEdit} channelName={channelName(d.channelId)} />
      ))}

      {canEdit ? (
        <form className="form-grid compact" action={addAction} style={{ marginTop: "1rem" }}>
          <label>
            Channel
            {channels && channels.length > 0 ? (
              <select name="channelId" required defaultValue="">
                <option value="" disabled>
                  Pick a channel
                </option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                name="channelId"
                required
                pattern="^\d{17,20}$"
                placeholder={channels === null ? "Loading channels…" : "Channel ID"}
              />
            )}
          </label>
          <div className="form-actions">
            <button className="button" type="submit" disabled={addPending}>
              {addPending ? "Posting…" : "Add weekly digest"}
            </button>
            {addState.message ? (
              <p className={addState.ok ? "form-message ok" : "form-message error"}>{addState.message}</p>
            ) : null}
          </div>
        </form>
      ) : null}
    </section>
  );
}

function DigestRow({
  guildId,
  digest,
  canEdit,
  channelName,
}: {
  guildId: string;
  digest: WeeklyDigestSummary;
  canEdit: boolean;
  channelName?: string;
}) {
  const [refreshState, refreshAction, refreshPending] = useActionState(refreshWeeklyDigestAction, emptyState);
  const [removeState, removeAction, removePending] = useActionState(removeWeeklyDigestAction, emptyState);
  const link = digest.messageId ? `https://discord.com/channels/${guildId}/${digest.channelId}/${digest.messageId}` : null;
  const state = !digest.messageId
    ? "Not posted yet"
    : digest.pinned
      ? "Posted and pinned"
      : "Posted, not pinned";

  return (
    <div className="digest-row">
      <span>
        {channelName ? <strong>#{channelName}</strong> : <code>{digest.channelId}</code>} ·{" "}
        {link ? (
          <a href={link} target="_blank" rel="noopener noreferrer">
            {state}
          </a>
        ) : (
          state
        )}
        {digest.lastEditedAt ? (
          <span className="muted" suppressHydrationWarning>
            {" "}
            · updated {relativeTime(digest.lastEditedAt)}
          </span>
        ) : null}
      </span>
      {digest.lastError ? <span className="form-message error">{digest.lastError}</span> : null}
      {canEdit ? (
        <>
          <form action={refreshAction}>
            <input type="hidden" name="digestId" value={digest.id} />
            <button className="button secondary" type="submit" disabled={refreshPending}>
              <RefreshCw size={14} aria-hidden />
              {refreshPending ? "Updating" : "Update now"}
            </button>
          </form>
          <form
            action={removeAction}
            onSubmit={(e) => {
              if (!window.confirm("Remove this weekly digest? Artemis deletes its message.")) e.preventDefault();
            }}
          >
            <input type="hidden" name="digestId" value={digest.id} />
            <button className="button secondary" type="submit" disabled={removePending}>
              <Trash2 size={14} aria-hidden />
              Remove
            </button>
          </form>
        </>
      ) : null}
      {refreshState.message && !refreshState.ok ? <span className="form-message error">{refreshState.message}</span> : null}
      {removeState.message && !removeState.ok ? <span className="form-message error">{removeState.message}</span> : null}
    </div>
  );
}
