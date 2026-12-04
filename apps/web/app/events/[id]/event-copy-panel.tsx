"use client";

import { useActionState, useState } from "react";
import { Copy, Save } from "lucide-react";
import { ActionState, duplicateEventAction, saveTemplateAction } from "../../actions";

const emptyState: ActionState = { ok: false, message: "" };

// P05: copy this event to a new date, or save its setup as a template.
// Copies start as drafts; nothing is posted until you publish them.
export function EventCopyPanel({
  eventId,
  defaultTitle,
  defaultStartTime,
  defaultEndTime,
  timeZone,
}: {
  eventId: string;
  defaultTitle: string;
  defaultStartTime: string;
  defaultEndTime: string;
  timeZone: string;
}) {
  // One key per opened form, so a double submit makes one copy.
  const [duplicateKey] = useState(() => crypto.randomUUID());
  const [templateKey, setTemplateKey] = useState(() => crypto.randomUUID());
  const [dupState, dupAction, dupPending] = useActionState(duplicateEventAction, emptyState);
  const [tplState, tplAction, tplPending] = useActionState(
    async (prev: ActionState, formData: FormData) => {
      const result = await saveTemplateAction(prev, formData);
      if (result.ok) setTemplateKey(crypto.randomUUID());
      return result;
    },
    emptyState,
  );

  return (
    <details className="section-panel">
      <summary className="section-heading" style={{ cursor: "pointer" }}>
        <div>
          <h2>Copy event</h2>
          <p className="muted">Make a draft copy on a new date, or save this setup as a template.</p>
        </div>
      </summary>

      <form className="form-grid compact" action={dupAction}>
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="requestId" value={duplicateKey} />
        <input type="hidden" name="timezone" value={timeZone} />
        <label>
          Name
          <input name="title" maxLength={120} defaultValue={defaultTitle} />
        </label>
        <label>
          Date
          <input name="date" type="date" required />
        </label>
        <label>
          Starts
          <input name="startTime" type="time" required defaultValue={defaultStartTime} />
        </label>
        <label>
          Ends
          <input name="endTime" type="time" defaultValue={defaultEndTime} />
        </label>
        <div className="form-actions span-all">
          <button className="button" type="submit" disabled={dupPending}>
            <Copy size={16} />
            {dupPending ? "Copying" : "Make a draft copy"}
          </button>
          <small className="muted">
            Copies the details and signup settings. Signups, {"hosts'"} groups, seating and the Discord post stay
            with this event.
          </small>
          {dupState.message ? (
            <p className={dupState.ok ? "form-message ok" : "form-message error"}>{dupState.message}</p>
          ) : null}
        </div>
      </form>

      <form className="form-grid compact" action={tplAction} style={{ marginTop: "1rem" }}>
        <input type="hidden" name="eventId" value={eventId} />
        <input type="hidden" name="requestId" value={templateKey} />
        <label>
          Template name
          <input name="name" required maxLength={80} placeholder={defaultTitle} />
        </label>
        <div className="form-actions">
          <button className="button secondary" type="submit" disabled={tplPending}>
            <Save size={16} />
            {tplPending ? "Saving" : "Save as template"}
          </button>
          {tplState.message ? (
            <p className={tplState.ok ? "form-message ok" : "form-message error"}>{tplState.message}</p>
          ) : null}
        </div>
      </form>
    </details>
  );
}
