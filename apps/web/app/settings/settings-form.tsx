"use client";

import { FormEvent, useActionState, useEffect, useRef, useState } from "react";
import { GuildSettings, RoleChoice } from "../../src/lib/artemis-api";
import { RoleField } from "./role-field";
import { updateSettingsAction, ActionState } from "../actions";
import { formatDateTime } from "../../src/lib/format";

const emptyState: ActionState = { ok: false, message: "" };

type ChannelOption = { id: string; name: string };

export function SettingsForm({
  settings,
  canEdit,
  currentUserId,
  guildId,
  timeZone,
}: {
  settings: GuildSettings | null;
  canEdit: boolean;
  currentUserId: string;
  guildId: string;
  timeZone: string;
}) {
  const [state, action, pending] = useActionState(updateSettingsAction, emptyState);
  const formRef = useRef<HTMLFormElement>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [lastAttemptedAt, setLastAttemptedAt] = useState<string | null>(null);
  const [validationMessage, setValidationMessage] = useState<string>("");

  // Live channel list fetched from the guild-channels proxy.
  const [channels, setChannels] = useState<ChannelOption[]>([]);
  const [channelsLoaded, setChannelsLoaded] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState(settings?.defaultEventChannelId ?? "");
  // Controlled so a failed save keeps what was typed and ticked: React resets
  // uncontrolled fields after a form action, and "Retry save" then saved the
  // old values (live test 2026-12-05).
  const [timezoneValue, setTimezoneValue] = useState(settings?.defaultTimezone ?? "America/New_York");
  const [dmsOn, setDmsOn] = useState(settings?.attendeeDmsEnabled ?? false);
  const [nativeOn, setNativeOn] = useState(settings?.nativeEventsEnabled ?? false);
  const [cleanupDays, setCleanupDays] = useState(String(settings?.temporaryRoleCleanupDays ?? 30));
  const [feedbackUrl, setFeedbackUrl] = useState(settings?.feedbackFormUrl ?? "");

  useEffect(() => {
    fetch(`/api/guilds/${guildId}/channels`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: ChannelOption[]) => {
        setChannels(data);
        setChannelsLoaded(true);
      })
      .catch(() => setChannelsLoaded(true));
  }, [guildId]);

  // Q07: role list for the role pickers (staff/admin only; null falls back to ID entry).
  const [roles, setRoles] = useState<RoleChoice[] | null>(null);
  useEffect(() => {
    fetch(`/api/guilds/${guildId}/roles`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: RoleChoice[]) => setRoles(data))
      .catch(() => setRoles(null));
  }, [guildId]);

  const isSnowflake = (value: string) => /^\d{17,20}$/.test(value.trim());
  const isTimezoneLike = (value: string) => /^[A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?$/.test(value.trim());

  const validateForm = () => {
    const form = formRef.current;
    if (!form) return "";

    const timezone = (form.elements.namedItem("defaultTimezone") as HTMLInputElement).value.trim();
    const channelId = selectedChannelId.trim();
    const adminRoleIds = (form.elements.namedItem("adminRoleIds") as HTMLTextAreaElement).value;
    const allRoleValues = [
      adminRoleIds,
      (form.elements.namedItem("staffRoleIds") as HTMLTextAreaElement).value,
      (form.elements.namedItem("ambassadorRoleIds") as HTMLTextAreaElement).value,
      (form.elements.namedItem("normalRoleIds") as HTMLTextAreaElement).value,
      (form.elements.namedItem("heroicRoleIds") as HTMLTextAreaElement).value,
    ]
      .join("\n")
      .split(/[\n,]+/)
      .map((v) => v.trim())
      .filter(Boolean);

    if (!timezone || !isTimezoneLike(timezone)) return "Enter a valid default timezone (e.g., America/New_York).";
    if (!channelId) return "Default event channel is required.";
    if (channels.length === 0 && !isSnowflake(channelId)) return "Default event channel ID must be a Discord snowflake (17–20 digits).";
    if (!adminRoleIds.trim()) return "At least one admin role ID is required to protect settings access.";
    if (allRoleValues.some((id) => !isSnowflake(id))) return "All role IDs must be valid Discord snowflakes (17–20 digits).";
    return "";
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (!canEdit) {
      event.preventDefault();
      return;
    }
    const message = validateForm();
    setValidationMessage(message);
    // Without preventDefault the action still ran, so these checks never
    // stopped a save (live test 2026-12-05).
    if (message) {
      event.preventDefault();
      return;
    }
    setLastAttemptedAt(new Date().toISOString());
    setToast(null);
  };

  useEffect(() => {
    if (state.message && !pending) {
      setToast({ type: state.ok ? "success" : "error", message: state.message });
    }
  }, [state, pending]);

  return (
    <form ref={formRef} action={action} onSubmit={onSubmit} className="settings-form">
      {!canEdit && (
        <div className="notice" data-tone="info">
          <p>
            <strong>Read only.</strong> Only people with an admin role can change settings. Ask an admin of this server.
          </p>
        </div>
      )}

      <section id="defaults" className="section-panel">
      <h2>Defaults for new events</h2>
      <div className="form-grid">
      <div className="field">
        <label htmlFor="settings-timezone">Time zone</label>
        <input
          id="settings-timezone"
          list="settings-timezones"
          name="defaultTimezone"
          value={timezoneValue}
          onChange={(e) => setTimezoneValue(e.target.value)}
          placeholder="America/New_York"
          required
          readOnly={!canEdit}
        />
        <datalist id="settings-timezones">
          <option value="America/New_York" />
          <option value="America/Chicago" />
          <option value="America/Denver" />
          <option value="America/Los_Angeles" />
          <option value="Europe/London" />
          <option value="UTC" />
        </datalist>
      </div>
      <div className="field">
        <label htmlFor="settings-channel">Event channel</label>
        {/* Hidden field always carries the value so form submission works for both picker and text fallback */}
        <input type="hidden" name="defaultEventChannelId" value={selectedChannelId} />
        {channelsLoaded && channels.length > 0 ? (
          <select
            id="settings-channel"
            value={selectedChannelId}
            onChange={(e) => setSelectedChannelId(e.target.value)}
            required
            disabled={!canEdit}
          >
            <option value="">— select a channel —</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                #{ch.name}
              </option>
            ))}
          </select>
        ) : (
          <input
            id="settings-channel"
            value={selectedChannelId}
            onChange={(e) => setSelectedChannelId(e.target.value)}
            placeholder={channelsLoaded ? "Channel ID" : "Loading channels…"}
            required
            readOnly={!canEdit}
          />
        )}
      </div>
      </div>
      </section>

      <section id="roles" className="section-panel">
      <h2>Who can do what</h2>
      <p className="muted">
        {roles
          ? "Tick the roles for each group. These roles only need to exist; Artemis does not hand them out."
          : "Paste Discord role IDs from Developer Mode: right-click role → Copy ID, then paste one per line."}
      </p>
      <div className="role-grid">
      <RoleField name="staffRoleIds" label="Staff roles" initial={settings?.staffRoleIds ?? []} roles={roles} canEdit={canEdit} />
      <RoleField
        name="adminRoleIds"
        label="Admin roles"
        hint="Required. Only these roles can change settings."
        initial={settings?.adminRoleIds ?? []}
        roles={roles}
        canEdit={canEdit}
      />
      <RoleField name="ambassadorRoleIds" label="Ambassador roles" initial={settings?.ambassadorRoleIds ?? []} roles={roles} canEdit={canEdit} />
      <RoleField name="normalRoleIds" label="Regular player roles" initial={settings?.normalRoleIds ?? []} roles={roles} canEdit={canEdit} />
      <RoleField name="heroicRoleIds" label="Heroic player roles" initial={settings?.heroicRoleIds ?? []} roles={roles} canEdit={canEdit} />
      </div>
      </section>

      <section id="player-messages" className="section-panel">
      <h2>Player messages</h2>
      <div className="field">
        <label className="check">
          <input
            name="attendeeDmsEnabled"
            type="checkbox"
            checked={dmsOn}
            onChange={(e) => setDmsOn(e.target.checked)}
            disabled={!canEdit}
          />
          Send signup confirmations and event reminders by DM
        </label>
        <small className="muted">
          Off by default. When on, players get a DM when they sign up and a reminder before each event
          (24 hours before unless the event says otherwise). Players can mute an event or turn these DMs
          off from My signup. Table assignment messages are sent either way.
        </small>
      </div>
      </section>

      <section id="discord-events" className="section-panel">
      <h2>Discord events</h2>
      <div className="field">
        <label className="check">
          <input
            name="nativeEventsEnabled"
            type="checkbox"
            checked={nativeOn}
            onChange={(e) => setNativeOn(e.target.checked)}
            disabled={!canEdit}
          />
          Also list events in Discord&apos;s Events tab
        </label>
        <small className="muted">
          Off by default. When on, each posted event within the next 30 days also appears as a Discord scheduled
          event that links to its post, and follows time changes and cancellations. Signups still happen on the
          post: &quot;Interested&quot; in Discord does not save a seat. Artemis needs the Create Events permission.
          Turning this off stops updates but leaves existing Discord events in place.
        </small>
      </div>
      </section>

      <section id="policies" className="section-panel">
      <h2>Clean-up and feedback</h2>
      <div className="form-grid">
      <div className="field">
        <label htmlFor="settings-cleanup">Remove event roles after (days, 1–90)</label>
        <input
          id="settings-cleanup"
          name="temporaryRoleCleanupDays"
          type="number"
          min={1}
          max={90}
          value={cleanupDays}
          onChange={(e) => setCleanupDays(e.target.value)}
          readOnly={!canEdit}
        />
      </div>
      <div className="field">
        <label htmlFor="settings-feedback">Feedback form link</label>
        <input
          id="settings-feedback"
          name="feedbackFormUrl"
          value={feedbackUrl}
          onChange={(e) => setFeedbackUrl(e.target.value)}
          placeholder="https://forms.gle/..."
          readOnly={!canEdit}
        />
      </div>
      </div>
      </section>

      <div className="save-bar">
        <div className="save-bar-status">
          {validationMessage && <p className="form-message error">{validationMessage}</p>}
          {toast && <p className={toast.type === "success" ? "form-message ok" : "form-message error"} role="status">{toast.message}</p>}
          {!validationMessage && !toast ? (
            /* Formatted in the server's zone on both server and browser, so the markup matches. */
            <p className="muted">
              {settings?.updatedAt
                ? `Last saved ${formatDateTime(settings.updatedAt, timeZone)}${
                    settings.updatedByDiscordId === currentUserId ? " by you" : ""
                  }.`
                : "Not saved yet."}
            </p>
          ) : null}
          {lastAttemptedAt && toast?.type === "error" ? (
            <p className="muted">Tried {formatDateTime(lastAttemptedAt, timeZone)}.</p>
          ) : null}
        </div>
        <div className="page-actions">
          {toast?.type === "error" && canEdit && (
            <button className="button secondary" type="button" onClick={() => formRef.current?.requestSubmit()} disabled={pending}>
              Retry save
            </button>
          )}
          <button className="button" type="submit" disabled={pending || !canEdit}>
            {pending ? "Saving…" : "Save settings"}
          </button>
        </div>
      </div>
    </form>
  );
}
