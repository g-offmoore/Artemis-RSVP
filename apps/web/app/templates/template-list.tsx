"use client";

import { useActionState, useState } from "react";
import { CalendarPlus, Trash2 } from "lucide-react";
import { EVENT_KIND_PRESETS, type EventKind } from "@artemis/domain/event-kinds";
import { EventTemplateSummary } from "../../src/lib/artemis-api";
import { ActionState, createFromTemplateAction, deleteTemplateAction } from "../actions";
import { isKnownKind } from "../event-kind-fields";

const emptyState: ActionState = { ok: false, message: "" };

export function TemplateList({ templates, timeZone }: { templates: EventTemplateSummary[]; timeZone: string }) {
  if (templates.length === 0) {
    return <p className="muted">No templates yet.</p>;
  }
  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      {templates.map((t) => (
        <TemplateRow key={t.id} template={t} timeZone={timeZone} />
      ))}
    </div>
  );
}

function TemplateRow({ template, timeZone }: { template: EventTemplateSummary; timeZone: string }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [useResult, useAction, usePending] = useActionState(createFromTemplateAction, emptyState);
  const [delState, delAction, delPending] = useActionState(deleteTemplateAction, emptyState);
  const kind: EventKind = isKnownKind(template.eventType?.kind) ? template.eventType.kind : "TTRPG";
  const hours = template.durationMinutes / 60;

  return (
    <article className="section-panel" style={{ margin: 0 }}>
      <div className="section-heading">
        <div>
          <h2 style={{ margin: 0 }}>{template.name}</h2>
          <p className="muted" style={{ margin: 0 }}>
            {EVENT_KIND_PRESETS[kind].name} · {template.gameSystem} · {Number.isInteger(hours) ? hours : hours.toFixed(1)}h
            {template.capacity ? ` · ${template.capacity} spots` : ""}
          </p>
        </div>
        <form
          action={delAction}
          onSubmit={(e) => {
            if (!window.confirm(`Delete the template "${template.name}"? Events made from it are not affected.`)) {
              e.preventDefault();
            }
          }}
        >
          <input type="hidden" name="templateId" value={template.id} />
          <button className="button secondary" type="submit" disabled={delPending} title="Delete template">
            <Trash2 size={16} />
            Delete
          </button>
        </form>
      </div>
      {delState.message && !delState.ok ? <p className="form-message error">{delState.message}</p> : null}

      <form className="form-grid compact" action={useAction}>
        <input type="hidden" name="templateId" value={template.id} />
        <input type="hidden" name="requestId" value={requestId} />
        <input type="hidden" name="timezone" value={timeZone} />
        <label>
          Name
          <input name="title" maxLength={120} defaultValue={template.title} />
        </label>
        <label>
          Date
          <input name="date" type="date" required />
        </label>
        <label>
          Starts
          <input name="startTime" type="time" required />
        </label>
        {!template.channelId ? (
          <label>
            Channel ID
            <input name="channelId" required pattern="^\d{17,20}$" placeholder="123456789012345678" />
          </label>
        ) : null}
        <div className="form-actions span-all">
          <button className="button" type="submit" disabled={usePending}>
            <CalendarPlus size={16} />
            {usePending ? "Creating" : "Make a draft event"}
          </button>
          {useResult.message ? (
            <p className={useResult.ok ? "form-message ok" : "form-message error"}>{useResult.message}</p>
          ) : null}
        </div>
      </form>
    </article>
  );
}
