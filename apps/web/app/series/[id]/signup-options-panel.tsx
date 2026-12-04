"use client";

import { useActionState, useState } from "react";
import { EVENT_KIND_PRESETS, type EventKind } from "@artemis/domain/event-kinds";
import { EventTypeConfig } from "../../../src/lib/artemis-api";
import { KindSelect, KindSettingsFields, isKnownKind } from "../../event-kind-fields";
import { updateSeriesEventTypeAction, ActionState } from "../../actions";

const emptyState: ActionState = { ok: false, message: "" };

export function SeriesSignupOptionsPanel({
  seriesId,
  current,
}: {
  seriesId: string;
  current: EventTypeConfig;
}) {
  const [expanded, setExpanded] = useState(false);
  const savedKind: EventKind = isKnownKind(current.kind) ? current.kind : "TTRPG";
  const [kind, setKind] = useState<EventKind>(savedKind);
  const [state, action, pending] = useActionState(updateSeriesEventTypeAction, emptyState);

  const summary = [
    EVENT_KIND_PRESETS[savedKind].name,
    current.requiresRsvp ? "signups" : "no signups",
    current.allowsGuests ? `guests (up to ${current.maxGuestsPerRsvp})` : "no guests",
    current.usesWaitlist ? "waitlist" : null,
    current.requiresAmbassadors ? "hosts" : null,
    current.requiresTableAssignment ? "seating" : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <section className="section-panel" aria-labelledby="signup-options-heading">
      <div className="section-heading">
        <div>
          <h2 id="signup-options-heading" style={{ margin: 0 }}>Series signup settings</h2>
          <p className="muted">
            New events in this series copy these settings. Events already
            created keep their own.
          </p>
        </div>
        <button
          className="button secondary"
          type="button"
          onClick={() => setExpanded((e) => !e)}
          style={{ fontSize: "0.8rem" }}
        >
          {expanded ? "Collapse" : "Edit"}
        </button>
      </div>

      {!expanded && (
        <p className="muted" style={{ margin: 0 }}>
          <strong>{current.name}</strong> &mdash; {summary || "default settings"}
        </p>
      )}

      {expanded && (
        <form action={action} style={{ marginTop: "1rem" }}>
          <input type="hidden" name="seriesId" value={seriesId} />
          <div className="field" style={{ marginBottom: "1rem" }}>
            <KindSelect value={kind} onChange={setKind} />
          </div>
          <KindSettingsFields key={kind} kind={kind} current={current} />

          {state.message && (
            <p className={state.ok ? "success" : "error"} style={{ margin: "0.5rem 0" }}>
              {state.message}
            </p>
          )}
          <button type="submit" disabled={pending} className="button secondary">
            {pending ? "Saving…" : "Save series signup settings"}
          </button>
        </form>
      )}
    </section>
  );
}
