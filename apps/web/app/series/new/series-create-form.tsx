"use client";

import { useActionState, useEffect, useState } from "react";
import { CalendarRange } from "lucide-react";
import { ActionState, createSeriesAction } from "../../actions";
import type { ChannelSummary } from "../../../src/lib/artemis-api";
import { GameField } from "../../event-kind-fields";
import { RecurrenceBuilder } from "../recurrence-builder";

const initialState: ActionState = { ok: false, message: "" };

const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "UTC"];

function clockLabel(totalMinutes: number) {
  const m = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(min).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

export function SeriesCreateForm({
  guildId,
  defaultChannelId,
  defaultTimezone,
}: {
  guildId: string;
  defaultChannelId?: string;
  defaultTimezone?: string;
}) {
  const [state, formAction, pending] = useActionState(createSeriesAction, initialState);
  const [timezone, setTimezone] = useState(defaultTimezone ?? "America/New_York");
  // One time picker; the action still receives startHour and startMinute.
  const [startTime, setStartTime] = useState("18:00");
  const [durationMinutes, setDurationMinutes] = useState(240);
  const [channels, setChannels] = useState<ChannelSummary[] | null>(null);
  const [channelId, setChannelId] = useState(defaultChannelId ?? "");

  useEffect(() => {
    fetch(`/api/guilds/${encodeURIComponent(guildId)}/channels`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data: ChannelSummary[]) => {
        setChannels(data);
        setChannelId((prev) => (data.some((c) => c.id === prev) ? prev : (data[0]?.id ?? prev)));
      })
      .catch(() => setChannels([]));
  }, [guildId]);

  const [hh, mm] = startTime.split(":").map((x) => Number(x) || 0);
  const startHour = Math.min(23, Math.max(0, hh));
  const startMinute = Math.min(59, Math.max(0, mm));
  const zones = ZONES.includes(timezone) ? ZONES : [timezone, ...ZONES];

  return (
    <section className="section-panel" aria-label="New series">

      <form className="create-form" action={formAction}>
        <fieldset>
          <legend>What</legend>
          <div className="form-grid">
            <label>
              Series name
              <input name="name" required maxLength={120} placeholder="Friday game night" />
            </label>
            <GameField placeholder="D&D" />
          </div>
        </fieldset>

        <fieldset>
          <legend>Time</legend>
          <div className="form-grid">
            <label>
              Starts at
              <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              <input type="hidden" name="startHour" value={startHour} />
              <input type="hidden" name="startMinute" value={startMinute} />
            </label>
            <label>
              Length (minutes)
              <input
                name="durationMinutes"
                type="number"
                min={30}
                max={720}
                step={15}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                required
              />
              <small className="muted">Ends at {clockLabel(startHour * 60 + startMinute + (durationMinutes || 0))}.</small>
            </label>
            <label>
              Time zone
              <select name="timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)} required>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </fieldset>

        <RecurrenceBuilder timezone={timezone} />

        <fieldset>
          <legend>Where</legend>
          <label>
            Discord channel
            {channels && channels.length > 0 ? (
              <select name="defaultChannelId" value={channelId} onChange={(e) => setChannelId(e.target.value)} required>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                name="defaultChannelId"
                value={channelId}
                onChange={(e) => setChannelId(e.target.value.trim())}
                required={!defaultChannelId}
                pattern="^\d{17,20}$"
                title="Discord channel IDs are numeric and usually 17–20 digits."
                placeholder={channels === null ? "Loading channels…" : "Channel ID"}
              />
            )}
            {channels && channels.length === 0 ? (
              <small className="muted">Artemis couldn't list channels. Paste the channel ID instead.</small>
            ) : null}
          </label>
        </fieldset>

        <div className="form-actions">
          <button className="button" type="submit" disabled={pending}>
            <CalendarRange size={16} aria-hidden />
            {pending ? "Creating…" : "Create series"}
          </button>
          {state.message ? (
            <p className={state.ok ? "form-message ok" : "form-message error"} role="status">
              {state.message}
            </p>
          ) : null}
        </div>
      </form>
    </section>
  );
}
