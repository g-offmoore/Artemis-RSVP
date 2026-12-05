"use client";

import { useActionState } from "react";
import { AlertTriangle, Lock, Megaphone, Play, Plus, RefreshCw, XCircle } from "lucide-react";
import {
  ActionState,
  cancelEventAction,
  createTableAction,
  lockAssignmentsAction,
  publishDiscordPostAction,
  retryEventRoleAction,
  runAssignmentsAction,
} from "../../actions";
import { capitalize, eventWording } from "@artemis/domain/event-kinds";
import type { EventTypeConfig } from "../../../src/lib/artemis-api";

// The event page's controls, split so the layout can put each where it is
// needed: the next step, the seating tab, the details tab. Actions and form
// fields are unchanged from the single "Manage Event" panel they replace.

const initialState: ActionState = { ok: false, message: "" };

type EventRole = {
  id: string;
  roleType: string;
  name: string;
  discordRoleId?: string | null;
  failedAt?: string | null;
  lastError?: string | null;
  expiresAt: string;
  deletedAt?: string | null;
};

function Message({ state }: { state: ActionState }) {
  if (!state.message) return null;
  return (
    <p className={state.ok ? "form-message ok" : "form-message error"} role="status">
      {state.message}
    </p>
  );
}

/** Post the event to Discord, or update the existing post. */
export function PublishButton({
  eventId,
  messageId,
  status,
  primary = false,
}: {
  eventId: string;
  messageId?: string;
  status: string;
  primary?: boolean;
}) {
  const [state, action, pending] = useActionState(publishDiscordPostAction, initialState);
  return (
    <form action={action}>
      <input type="hidden" name="eventId" value={eventId} />
      {messageId ? (
        <button
          className={primary ? "button" : "button secondary"}
          type="submit"
          disabled={pending || status === "CANCELLED"}
          title="Update the existing Discord post with the latest event data"
        >
          <RefreshCw size={16} aria-hidden />
          {pending ? "Updating…" : "Update Discord post"}
        </button>
      ) : (
        <button
          className={primary ? "button" : "button secondary"}
          type="submit"
          disabled={pending || status === "CANCELLED"}
        >
          <Megaphone size={16} aria-hidden />
          {pending ? "Posting…" : "Post to Discord"}
        </button>
      )}
      <Message state={state} />
    </form>
  );
}

/** Lock final seating. Asks first: after this, changes are organizer-only. */
export function LockSeatingButton({
  eventId,
  status,
  assignmentLockedAt,
  primary = false,
}: {
  eventId: string;
  status: string;
  assignmentLockedAt?: string;
  primary?: boolean;
}) {
  const [state, action, pending] = useActionState(lockAssignmentsAction, initialState);
  const isLocked = Boolean(assignmentLockedAt);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (isLocked) {
          e.preventDefault();
          return;
        }
        if (
          !window.confirm(
            "Lock final assignments for this event? This will confirm projected seating. After lock, changes should be organizer-only emergency changes.",
          )
        )
          e.preventDefault();
      }}
    >
      <input type="hidden" name="eventId" value={eventId} />
      <button
        className={primary ? "button" : "button secondary"}
        type="submit"
        disabled={pending || isLocked || status === "CANCELLED"}
      >
        <Lock size={16} aria-hidden />
        {pending ? "Locking…" : isLocked ? "Seating locked" : "Lock seating"}
      </button>
      <Message state={state} />
    </form>
  );
}

/** Re-run the seating plan from current signups. */
export function RunSeatingButton({ eventId, status }: { eventId: string; status: string }) {
  const [state, action, pending] = useActionState(runAssignmentsAction, initialState);
  return (
    <form action={action}>
      <input type="hidden" name="eventId" value={eventId} />
      <button className="button secondary" type="submit" disabled={pending || status === "CANCELLED"}>
        <Play size={16} aria-hidden />
        {pending ? "Running…" : "Run seating again"}
      </button>
      <Message state={state} />
    </form>
  );
}

/** Seating tab tools: event role health, re-run, lock, add a group. */
export function SeatingControls({
  eventId,
  gameSystem,
  status,
  assignmentLockedAt,
  roles,
  eventType,
  showLock = true,
  currentUser,
  hosts = [],
}: {
  eventId: string;
  gameSystem: string;
  eventType?: EventTypeConfig;
  status: string;
  assignmentLockedAt?: string;
  roles?: EventRole[];
  showLock?: boolean;
  currentUser: { discordUserId: string; displayName: string };
  /** Other hosts from the Hosts page who can be given a {group}. */
  hosts?: Array<{ discordUserId: string; displayName: string }>;
}) {
  const [tableState, tableAction, tablePending] = useActionState(createTableAction, initialState);
  const [roleRetryState, roleRetryAction, roleRetryPending] = useActionState(retryEventRoleAction, initialState);
  const w = eventWording(eventType, gameSystem);
  const playerRole = roles?.find((r) => r.roleType === "PLAYER");
  const roleFailed = playerRole && !playerRole.discordRoleId && playerRole.failedAt;
  const rolePending = playerRole && !playerRole.discordRoleId && !playerRole.failedAt;
  const roleExpired = playerRole?.deletedAt;

  return (
    <>
      {roleFailed && (
        <div className="notice" data-tone="danger" role="alert">
          <AlertTriangle size={18} aria-hidden />
          <div>
            <p>
              <strong>The Discord role for this event could not be created.</strong> {playerRole.lastError ?? "Unknown error."}
            </p>
            <form action={roleRetryAction} style={{ marginTop: "0.5rem" }}>
              <input type="hidden" name="eventId" value={eventId} />
              <button className="button secondary small" type="submit" disabled={roleRetryPending}>
                <RefreshCw size={14} aria-hidden />
                {roleRetryPending ? "Retrying…" : "Try again"}
              </button>
              <Message state={roleRetryState} />
            </form>
          </div>
        </div>
      )}
      {rolePending && !roleFailed && <p className="form-message muted">The Discord role for this event is being created.</p>}
      {roleExpired && <p className="form-message muted">The Discord role for this event has expired and was removed.</p>}

      {w.seated ? (
        <div className="section-heading">
          <div>
            <h3>Seating plan</h3>
            <p>
              Artemis seats {w.attendees.toLowerCase()} as they sign up. Run it again after big changes; lock it when you are ready to
              tell everyone where they sit.
            </p>
          </div>
          <div className="page-actions">
            <RunSeatingButton eventId={eventId} status={status} />
            {showLock ? <LockSeatingButton eventId={eventId} status={status} assignmentLockedAt={assignmentLockedAt} /> : null}
          </div>
        </div>
      ) : null}

      {w.hostsEnabled ? (
        <details className="section-panel">
          <summary>
            <div>
              <h2>Add a {w.group}</h2>
              <p>
                Usually {w.hosts} add their own from Discord. Add one here for a {w.host} who can&apos;t.
              </p>
            </div>
          </summary>
          <form className="form-grid compact" action={tableAction}>
            <input type="hidden" name="eventId" value={eventId} />
            <label>
              {capitalize(w.host)}
              <select name="hostDiscordId" defaultValue={currentUser.discordUserId}>
                <option value={currentUser.discordUserId}>Me ({currentUser.displayName})</option>
                {hosts.map((h) => (
                  <option key={h.discordUserId} value={h.discordUserId}>
                    {h.displayName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {capitalize(w.group)} name
              <input name="title" maxLength={120} placeholder={`${w.host}'s ${w.group}`} />
            </label>
            {w.usesCategories ? (
              <label>
                Type
                <select name="tableType" defaultValue="MIXED">
                  <option value="NORMAL">Normal</option>
                  <option value="HEROIC">Heroic</option>
                  <option value="MIXED">Mixed</option>
                </select>
              </label>
            ) : null}
            <label>
              Soft cap
              <input name="softCap" type="number" min={1} max={20} defaultValue={6} />
              <small className="muted">Artemis fills to this first.</small>
            </label>
            <label>
              Hard cap
              <input name="hardCap" type="number" min={1} max={20} defaultValue={7} />
              <small className="muted">Never more than this.</small>
            </label>
            <div className="form-actions span-all">
              <button className="button" type="submit" disabled={tablePending || status === "CANCELLED"}>
                <Plus size={16} aria-hidden />
                {tablePending ? "Adding…" : `Add ${w.group}`}
              </button>
              <Message state={tableState} />
            </div>
          </form>
        </details>
      ) : null}
    </>
  );
}

/** Cancel the event. The event stays visible, marked Cancelled. */
export function CancelEvent({ eventId, status }: { eventId: string; status: string }) {
  const [state, action, pending] = useActionState(cancelEventAction, initialState);
  return (
    <form
      className="danger-row"
      action={action}
      onSubmit={(event) => {
        if (!window.confirm("Cancel this event?")) event.preventDefault();
      }}
    >
      <div style={{ flex: 1, minWidth: "16rem" }}>
        <strong>Cancel this event</strong>
        <p className="muted" style={{ margin: 0 }}>
          It stays here, marked Cancelled, so you keep the record.
        </p>
      </div>
      <input type="hidden" name="eventId" value={eventId} />
      <button className="button danger" type="submit" disabled={pending || status === "CANCELLED"}>
        <XCircle size={16} aria-hidden />
        {pending ? "Cancelling…" : status === "CANCELLED" ? "Cancelled" : "Cancel event"}
      </button>
      <Message state={state} />
    </form>
  );
}
