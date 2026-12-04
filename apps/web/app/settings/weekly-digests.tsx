"use client";

import { useActionState } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { WeeklyDigestSummary } from "../../src/lib/artemis-api";
import {
  ActionState,
  createWeeklyDigestAction,
  refreshWeeklyDigestAction,
  removeWeeklyDigestAction,
} from "../actions";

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

  return (
    <section className="section-panel" aria-labelledby="digest-heading">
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
        <DigestRow key={d.id} guildId={guildId} digest={d} canEdit={canEdit} />
      ))}

      {canEdit ? (
        <form className="form-grid compact" action={addAction} style={{ marginTop: "1rem" }}>
          <label>
            Channel ID
            <input name="channelId" required pattern="^\d{17,20}$" placeholder="123456789012345678" />
          </label>
          <div className="form-actions">
            <button className="button" type="submit" disabled={addPending}>
              {addPending ? "Posting" : "Add weekly digest"}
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

function DigestRow({ guildId, digest, canEdit }: { guildId: string; digest: WeeklyDigestSummary; canEdit: boolean }) {
  const [refreshState, refreshAction, refreshPending] = useActionState(refreshWeeklyDigestAction, emptyState);
  const [removeState, removeAction, removePending] = useActionState(removeWeeklyDigestAction, emptyState);
  const link = digest.messageId ? `https://discord.com/channels/${guildId}/${digest.channelId}/${digest.messageId}` : null;
  const state = !digest.messageId
    ? "Not posted yet"
    : digest.pinned
      ? "Posted and pinned"
      : "Posted, not pinned";

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center", marginBottom: "0.5rem" }}>
      <span>
        Channel <code>{digest.channelId}</code> · {link ? <a href={link} target="_blank" rel="noopener noreferrer">{state}</a> : state}
        {digest.lastEditedAt ? <span className="muted"> · updated {new Date(digest.lastEditedAt).toLocaleString()}</span> : null}
      </span>
      {digest.lastError ? <span className="form-message error">{digest.lastError}</span> : null}
      {canEdit ? (
        <>
          <form action={refreshAction}>
            <input type="hidden" name="digestId" value={digest.id} />
            <button className="button secondary" type="submit" disabled={refreshPending}>
              <RefreshCw size={14} />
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
              <Trash2 size={14} />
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
