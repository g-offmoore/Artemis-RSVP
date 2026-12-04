"use client";

import { useActionState, useState } from "react";
import { EVENT_KIND_PRESETS, type EventKind } from "@artemis/domain/event-kinds";
import { EventTypeConfig } from "../../../src/lib/artemis-api";
import { KindSelect, KindSettingsFields, isKnownKind } from "../../event-kind-fields";
import { updateEventTypeAction, ActionState } from "../../actions";

const emptyState: ActionState = { ok: false, message: "" };

export function SignupOptionsPanel({
  eventId,
  current,
}: {
  eventId: string;
  current: EventTypeConfig;
}) {
  const [expanded, setExpanded] = useState(false);
  const savedKind: EventKind = isKnownKind(current.kind) ? current.kind : "TTRPG";
  const [kind, setKind] = useState<EventKind>(savedKind);
  const [state, action, pending] = useActionState(updateEventTypeAction, emptyState);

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
    <section>
      <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "1rem" }}>
        <h2 style={{ margin: 0 }}>Signup settings</h2>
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
        <form action={action} style={{ padding: "1rem", background: "var(--color-surface, #1a1a2e)", borderRadius: "4px" }}>
          <input type="hidden" name="eventId" value={eventId} />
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
            {pending ? "Saving…" : "Save signup settings"}
          </button>
        </form>
      )}
    </section>
  );
}
