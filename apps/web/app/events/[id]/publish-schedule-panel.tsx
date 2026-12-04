"use client";

import { useActionState } from "react";
import { ActionState, schedulePublishAction, unschedulePublishAction } from "../../actions";

const emptyState: ActionState = { ok: false, message: "" };

// Q08: publish a draft automatically at a set time.
export function PublishSchedulePanel({
  eventId,
  timeZone,
  publishAt,
  lastError,
}: {
  eventId: string;
  timeZone: string;
  publishAt?: string | null;
  lastError?: string | null;
}) {
  const [state, action, pending] = useActionState(schedulePublishAction, emptyState);
  const [clearState, clearAction, clearPending] = useActionState(unschedulePublishAction, emptyState);
  const when = publishAt
    ? new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(publishAt))
    : null;

  return (
    <section className="section-panel" aria-labelledby="publish-schedule-heading">
      <h2 id="publish-schedule-heading">Publish later</h2>
      {when ? (
        <p role="status">
          Artemis will publish this event on <strong>{when}</strong> ({timeZone}).
        </p>
      ) : (
        <p className="muted">Pick a time and Artemis posts this draft and opens signups then.</p>
      )}
      {lastError ? <p className="form-message error">{lastError}</p> : null}
      <form className="form-grid compact" action={action}>
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="timezone" value={timeZone} />
        <label>
          Date
          <input type="date" name="date" required />
        </label>
        <label>
          Time ({timeZone})
          <input type="time" name="time" required />
        </label>
        <div className="form-actions">
          <button className="button" type="submit" disabled={pending}>
            {pending ? "Saving" : when ? "Change time" : "Schedule publish"}
          </button>
          {state.message ? <p className={state.ok ? "form-message ok" : "form-message error"}>{state.message}</p> : null}
        </div>
      </form>
      {when ? (
        <form action={clearAction} style={{ marginTop: "0.5rem" }}>
          <input type="hidden" name="eventId" value={eventId} />
          <button className="button secondary" type="submit" disabled={clearPending}>
            Don&apos;t publish automatically
          </button>
          {clearState.message && !clearState.ok ? <p className="form-message error">{clearState.message}</p> : null}
        </form>
      ) : null}
    </section>
  );
}
