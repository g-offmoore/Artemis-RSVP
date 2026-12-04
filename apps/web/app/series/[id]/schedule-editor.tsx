"use client";

import { useActionState, useState } from "react";
import type { RecurrenceSpec } from "@artemis/domain/recurrence";
import { ActionState, updateSeriesScheduleAction } from "../../actions";
import { RecurrenceBuilder } from "../recurrence-builder";

const initialState: ActionState = { ok: false, message: "" };

type Template = {
  defaultTitle: string;
  defaultGameSystem: string;
  defaultDescription: string | null;
  defaultStartHour: number;
  defaultStartMinute: number;
  defaultDurationMinutes: number;
};

// Q02: edit the series schedule and template, and say which occurrences the
// change applies to.
export function ScheduleEditor({
  seriesId,
  timezone,
  spec,
  template,
  occurrences,
}: {
  seriesId: string;
  timezone: string;
  spec: RecurrenceSpec | null;
  template: Template;
  occurrences: Array<{ id: string; label: string }>;
}) {
  const [state, action, pending] = useActionState(updateSeriesScheduleAction, initialState);
  const [scope, setScope] = useState<"TEMPLATE_ONLY" | "THIS_AND_FOLLOWING">("TEMPLATE_ONLY");
  const time = `${String(template.defaultStartHour).padStart(2, "0")}:${String(template.defaultStartMinute).padStart(2, "0")}`;

  return (
    <details className="section-panel">
      <summary>
        <strong>Edit schedule and template</strong>
      </summary>
      <form className="form-grid" action={action} style={{ marginTop: "1rem" }}>
        <input type="hidden" name="seriesId" value={seriesId} />
        <input type="hidden" name="orig_title" value={template.defaultTitle} />
        <input type="hidden" name="orig_gameSystem" value={template.defaultGameSystem} />
        <input type="hidden" name="orig_description" value={template.defaultDescription ?? ""} />
        <input type="hidden" name="orig_time" value={time} />
        <input type="hidden" name="orig_duration" value={template.defaultDurationMinutes} />
        <input type="hidden" name="orig_spec" value={spec ? JSON.stringify(spec) : ""} />
        <label>
          Title
          <input name="title" defaultValue={template.defaultTitle} maxLength={120} required />
        </label>
        <label>
          Game
          <input name="gameSystem" defaultValue={template.defaultGameSystem} maxLength={80} required />
        </label>
        <label>
          Start time ({timezone})
          <input name="time" type="time" defaultValue={time} required />
        </label>
        <label>
          Length (minutes)
          <input name="duration" type="number" min={30} max={720} defaultValue={template.defaultDurationMinutes} required />
        </label>
        <label className="span-all">
          Description
          <textarea name="description" rows={3} maxLength={2000} defaultValue={template.defaultDescription ?? ""} />
        </label>
        <RecurrenceBuilder timezone={spec?.timezone ?? timezone} initial={spec} />

        <fieldset className="span-all">
          <legend>Apply to</legend>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input
              type="radio"
              name="scope"
              value="TEMPLATE_ONLY"
              checked={scope === "TEMPLATE_ONLY"}
              onChange={() => setScope("TEMPLATE_ONLY")}
            />
            Only events generated from now on
          </label>
          <label style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
            <input
              type="radio"
              name="scope"
              value="THIS_AND_FOLLOWING"
              checked={scope === "THIS_AND_FOLLOWING"}
              onChange={() => setScope("THIS_AND_FOLLOWING")}
              disabled={occurrences.length === 0}
            />
            Also events already generated, starting from
            <select name="fromEventId" disabled={scope !== "THIS_AND_FOLLOWING"} aria-label="First event to change">
              {occurrences.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <small className="muted">
            Title, game, description, time and length carry over to those events. Events you edited on their own page
            keep their changes, and events that already started are left alone. A new repeat pattern never moves or
            removes events that already exist; it decides the dates generated after them.
          </small>
        </fieldset>

        <div className="form-actions span-all">
          <button className="button" type="submit" disabled={pending}>
            {pending ? "Saving" : "Save changes"}
          </button>
          {state.message ? <p className={state.ok ? "form-message ok" : "form-message error"}>{state.message}</p> : null}
        </div>
      </form>
    </details>
  );
}
