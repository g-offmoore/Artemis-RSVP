"use client";

import { EVENT_KINDS, EVENT_KIND_PRESETS, type EventKind, type EventSwitches } from "@artemis/domain/event-kinds";

// K01: the shared "what kind of event" controls. Picking a kind resets the
// switches and words to that kind's preset; staff can then change any of them.

export type EventKindDefaults = Partial<EventSwitches> & {
  kind?: string | null;
  name?: string | null;
  attendeeLabel?: string | null;
  hostLabel?: string | null;
  groupLabel?: string | null;
};

type SwitchKey = Exclude<keyof EventSwitches, "maxGuestsPerRsvp">;

export const SWITCH_FIELDS: Array<{ key: SwitchKey; label: string; description: string }> = [
  { key: "requiresRsvp", label: "Take signups", description: "People sign up from the Discord post." },
  { key: "allowsGuests", label: "Allow guests", description: "People can bring others with them." },
  { key: "usesWaitlist", label: "Waitlist", description: "When it's full, new signups wait for a spot." },
  { key: "requiresAmbassadors", label: "Hosts", description: "Hosts sign up to run a group." },
  { key: "requiresTableAssignment", label: "Seating", description: "Artemis seats people at groups before the event." },
  { key: "usesPlayerCategories", label: "Normal/Heroic signups", description: "D&D only. Players pick a tier." },
  { key: "createsTemporaryRoles", label: "Event Discord role", description: "Give signups a role for this event." },
  { key: "requiresAttendanceConfirmation", label: "Attendance", description: "Mark who came after the event." },
  { key: "sendsFeedbackPrompts", label: "Feedback", description: "Ask for feedback after the event." },
  { key: "allowsNameOnlyWalkIns", label: "Walk-ins without Discord", description: "Staff can add people by name." },
];

export function isKnownKind(value: unknown): value is EventKind {
  return typeof value === "string" && (EVENT_KINDS as readonly string[]).includes(value);
}

export function KindSelect({
  value,
  onChange,
  name = "kind",
}: {
  value: EventKind;
  onChange: (kind: EventKind) => void;
  name?: string;
}) {
  return (
    <label>
      Kind of event
      <select name={name} value={value} onChange={(e) => onChange(e.target.value as EventKind)}>
        {EVENT_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {EVENT_KIND_PRESETS[kind].name}
          </option>
        ))}
      </select>
      <small className="muted">{EVENT_KIND_PRESETS[value].description}</small>
    </label>
  );
}

// Labels and switches for one kind. Callers remount it (key={kind}) when the
// kind changes, so the defaults below are re-read from the new preset.
export function KindSettingsFields({
  kind,
  current,
  showName = true,
}: {
  kind: EventKind;
  // The saved settings. Used only while the kind matches what was saved.
  current?: EventKindDefaults;
  showName?: boolean;
}) {
  const preset = EVENT_KIND_PRESETS[kind];
  const saved = current && (current.kind ?? "TTRPG") === kind ? current : undefined;
  const switchDefault = (key: SwitchKey) => saved?.[key] ?? preset.switches[key];

  return (
    <>
      <input type="hidden" name="_signupOptionsSubmitted" value="1" />
      {showName ? (
        <div className="field" style={{ marginBottom: "0.75rem" }}>
          <label>
            Settings name
            <input
              name="eventTypeName"
              maxLength={120}
              defaultValue={saved?.name ?? preset.name}
              style={{ marginTop: "0.25rem" }}
            />
          </label>
        </div>
      ) : null}

      <p className="muted" style={{ margin: "0 0 0.5rem" }}>
        Words Artemis uses on Discord. Write irregular plurals as singular/plural, like Person/People.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(12rem, 1fr))", gap: "0.5rem 1rem", marginBottom: "0.75rem" }}>
        <label>
          People who come
          <input name="attendeeLabel" maxLength={40} defaultValue={saved?.attendeeLabel ?? ""} placeholder={preset.labels.attendee} />
        </label>
        <label>
          People who run it
          <input name="hostLabel" maxLength={40} defaultValue={saved?.hostLabel ?? ""} placeholder={preset.labels.host} />
        </label>
        <label>
          Groups
          <input name="groupLabel" maxLength={40} defaultValue={saved?.groupLabel ?? ""} placeholder={preset.labels.group} />
        </label>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(18rem, 1fr))", gap: "0.5rem 1.5rem", marginBottom: "0.75rem" }}>
        {SWITCH_FIELDS.map(({ key, label, description }) => (
          <label key={key} style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start", fontSize: "0.875rem" }}>
            <input
              type="checkbox"
              name={key}
              value="true"
              defaultChecked={switchDefault(key)}
              style={{ marginTop: "0.1rem", flexShrink: 0 }}
            />
            <span>
              {label}
              <span className="muted" style={{ display: "block", fontSize: "0.8rem" }}>{description}</span>
            </span>
          </label>
        ))}
      </div>

      <label style={{ display: "flex", gap: "0.5rem", alignItems: "center", fontSize: "0.875rem", marginBottom: "0.75rem" }}>
        Max guests per signup
        <input
          name="maxGuestsPerRsvp"
          type="number"
          min={0}
          max={20}
          defaultValue={saved?.maxGuestsPerRsvp ?? preset.switches.maxGuestsPerRsvp}
          style={{ width: "4rem" }}
        />
      </label>
    </>
  );
}

// Free-text game or activity, with common suggestions. Blank uses the kind's default.
export function GameField({ defaultValue, placeholder }: { defaultValue?: string; placeholder?: string }) {
  return (
    <label>
      Game or activity
      <input name="gameSystem" list="artemis-game-suggestions" maxLength={80} defaultValue={defaultValue} placeholder={placeholder} />
      <datalist id="artemis-game-suggestions">
        <option value="D&D" />
        <option value="Daggerheart" />
        <option value="Pathfinder" />
        <option value="Board games" />
        <option value="Magic: The Gathering" />
        <option value="Pokémon TCG" />
        <option value="Warhammer" />
      </datalist>
    </label>
  );
}

export function CapacityField({ defaultValue, name = "capacity" }: { defaultValue?: number | null; name?: string }) {
  return (
    <label>
      Spots
      <input name={name} type="number" min={1} max={10000} defaultValue={defaultValue ?? ""} placeholder="No limit" />
      <small className="muted">Used when there's no seating. Leave blank for no limit.</small>
    </label>
  );
}
