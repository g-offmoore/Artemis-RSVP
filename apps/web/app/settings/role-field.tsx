"use client";

import { useState } from "react";
import { RoleChoice } from "../../src/lib/artemis-api";

// Q07: pick roles by name instead of pasting IDs. The chosen IDs go in a
// hidden field with the same name the textarea used, so saving is unchanged.
// A saved role that no longer exists stays listed (and checked) as deleted
// until someone unticks it. Without a role list, falls back to the textarea.
export function RoleField({
  name,
  label,
  initial,
  roles,
  canEdit,
  hint,
}: {
  name: string;
  label: string;
  initial: string[];
  roles: RoleChoice[] | null;
  canEdit: boolean;
  hint?: string;
}) {
  const [chosen, setChosen] = useState<string[]>(initial);

  if (!roles) {
    return (
      <div className="field">
        <label>{label} (role IDs, one per line)</label>
        <textarea
          name={name}
          rows={3}
          defaultValue={initial.join("\n")}
          readOnly={!canEdit}
        />
      </div>
    );
  }

  const known = new Set(roles.map((r) => r.id));
  const missing = chosen.filter((id) => !known.has(id));
  const toggle = (id: string) =>
    setChosen((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );

  return (
    <>
      {/* Outside the fieldset: a disabled fieldset drops its fields from the form. */}
      <input type="hidden" name={name} value={chosen.join("\n")} />
      <fieldset className="field" disabled={!canEdit}>
      <legend>{label}</legend>
      {hint ? <small className="muted">{hint}</small> : null}
      <div
        style={{
          maxHeight: "12rem",
          overflowY: "auto",
          display: "grid",
          gap: "0.25rem",
          marginTop: "0.25rem",
        }}
      >
        {missing.map((id) => (
          <label
            key={id}
            className="form-message error"
            style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}
          >
            <input type="checkbox" checked onChange={() => toggle(id)} />
            Deleted role <code>{id}</code>
          </label>
        ))}
        {roles.map((r) => (
          <label
            key={r.id}
            style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}
          >
            <input
              type="checkbox"
              checked={chosen.includes(r.id)}
              onChange={() => toggle(r.id)}
            />
            {r.name}
            {r.managed ? (
              <span className="muted">(bot or integration role)</span>
            ) : null}
          </label>
        ))}
      </div>
      </fieldset>
    </>
  );
}
