"use client";

import { useActionState, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CalendarPlus, CalendarRange } from "lucide-react";
import { ActionState, createEventAction, createRecurringEventAction, previewEventTimeAction } from "./actions";
import { GuildSummary, ChannelSummary } from "../src/lib/artemis-api";
import { EVENT_KIND_PRESETS, type EventKind } from "@artemis/domain/event-kinds";
import { CapacityField, GameField, KindSelect, KindSettingsFields } from "./event-kind-fields";

const initialState: ActionState = { ok: false, message: "" };

const WEEKDAYS = [
  { value: "MON", label: "Monday" },
  { value: "TUE", label: "Tuesday" },
  { value: "WED", label: "Wednesday" },
  { value: "THU", label: "Thursday" },
  { value: "FRI", label: "Friday" },
  { value: "SAT", label: "Saturday" },
  { value: "SUN", label: "Sunday" },
];

export function EventCreateForm({
  defaultGuildId,
  defaultChannelId,
  defaultTimezone,
  authorizedGuilds,
}: {
  defaultGuildId?: string;
  defaultChannelId?: string;
  defaultTimezone?: string;
  authorizedGuilds?: GuildSummary[];
}) {
  const [isRecurring, setIsRecurring] = useState(false);
  const [selectedGuildId, setSelectedGuildId] = useState(defaultGuildId ?? "");
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [channelsLoading, setChannelsLoading] = useState(false);
  const [selectedChannelId, setSelectedChannelId] = useState(defaultChannelId ?? "");
  const [signupOptionsExpanded, setSignupOptionsExpanded] = useState(false);
  const [kind, setKind] = useState<EventKind>("TTRPG");
  const searchParams = useSearchParams();
  const prefilledDate = searchParams.get("createDate") ?? undefined;
  // P03 quick time entry: fills the exact fields below for review.
  const [quickWhen, setQuickWhen] = useState("");
  const [quickMessage, setQuickMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [quickPending, setQuickPending] = useState(false);
  const [dateValue, setDateValue] = useState(prefilledDate ?? "");
  const [startValue, setStartValue] = useState("");
  const [endValue, setEndValue] = useState("");

  async function fillFromQuickWhen(form: HTMLFormElement | null) {
    if (!form || !quickWhen.trim()) return;
    setQuickPending(true);
    const timeZone = String(new FormData(form).get("timezone") ?? "");
    const result = await previewEventTimeAction(quickWhen, timeZone).finally(() => setQuickPending(false));
    if (!result.ok) {
      setQuickMessage({ ok: false, text: result.message });
      return;
    }
    setDateValue(result.date);
    setStartValue(result.startTime);
    setEndValue(result.endTime);
    setQuickMessage({ ok: true, text: `${result.description}. Check the fields below, then create.` });
  }

  const [oneOffState, oneOffAction, oneOffPending] = useActionState(createEventAction, initialState);
  const [recurringState, recurringAction, recurringPending] = useActionState(createRecurringEventAction, initialState);

  // Fetch channels from the auth-gated route handler when the guild changes.
  useEffect(() => {
    if (!selectedGuildId) {
      setChannels([]);
      return;
    }
    setChannelsLoading(true);
    fetch(`/api/guilds/${encodeURIComponent(selectedGuildId)}/channels`)
      .then((r) => (r.ok ? r.json() : []))
      .then((data: ChannelSummary[]) => {
        setChannels(data);
        // If the guild changed, clear channel selection unless it's still valid.
        setSelectedChannelId((prev) => (data.some((c) => c.id === prev) ? prev : (data[0]?.id ?? "")));
      })
      .catch(() => setChannels([]))
      .finally(() => setChannelsLoading(false));
  }, [selectedGuildId]);

  const pending = oneOffPending || recurringPending;
  const state = isRecurring ? recurringState : oneOffState;
  const formAction = isRecurring ? recurringAction : oneOffAction;

  const hasGuilds = authorizedGuilds && authorizedGuilds.length > 1;

  return (
    <section className="section-panel" aria-labelledby="create-event-heading">
      <h2 id="create-event-heading">Create an event</h2>
      <p className="muted">It starts as a draft. You post it to Discord when it looks right.</p>

      <form className="create-form" action={formAction}>
        <div className="segmented" role="radiogroup" aria-label="How often">
          <label>
            <input type="radio" name="_repeat" checked={!isRecurring} onChange={() => setIsRecurring(false)} />
            <span>One time</span>
          </label>
          <label>
            <input type="radio" name="_repeat" checked={isRecurring} onChange={() => setIsRecurring(true)} />
            <span>Repeats weekly</span>
          </label>
        </div>

        <fieldset>
          <legend>When</legend>
          {!isRecurring ? (
            <div className="form-grid">
              <div className="span-all">
                <label htmlFor="quick-when">Type it the way you'd say it</label>
                <div className="input-row">
                  <input
                    id="quick-when"
                    value={quickWhen}
                    maxLength={200}
                    placeholder="fri 6pm, or next saturday 1pm for 4h"
                    onChange={(e) => setQuickWhen(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void fillFromQuickWhen(e.currentTarget.form);
                      }
                    }}
                  />
                  <button
                    className="button secondary"
                    type="button"
                    disabled={quickPending || !quickWhen.trim()}
                    onClick={(e) => void fillFromQuickWhen(e.currentTarget.form)}
                  >
                    {quickPending ? "Reading…" : "Fill in"}
                  </button>
                </div>
                {quickMessage ? (
                  <p className={quickMessage.ok ? "form-message ok" : "form-message error"} aria-live="polite">
                    {quickMessage.text}
                  </p>
                ) : (
                  <small className="muted">Or pick the date and times below.</small>
                )}
              </div>
              <label>
                Date
                <input name="date" type="date" required value={dateValue} onChange={(e) => setDateValue(e.target.value)} />
              </label>
              <label>
                Starts
                <input name="startTime" type="time" required value={startValue} onChange={(e) => setStartValue(e.target.value)} />
              </label>
              <label>
                Ends
                <input name="endTime" type="time" required value={endValue} onChange={(e) => setEndValue(e.target.value)} />
              </label>
            </div>
          ) : (
            <div className="form-grid">
              <label>
                Day
                <select name="weekday" defaultValue="FRI">
                  {WEEKDAYS.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
              </label>
              <label>
                How often
                <select name="intervalWeeks" defaultValue="1">
                  <option value="1">Every week</option>
                  <option value="2">Every other week</option>
                </select>
              </label>
              <label>
                Starts
                <input name="startTime" type="time" required defaultValue="18:00" />
              </label>
              <label>
                Length (minutes)
                <input name="durationMinutes" type="number" min={30} max={720} defaultValue={240} required />
              </label>
              <small className="muted span-all">
                The first one is the next matching day. Make more, or set a richer schedule, from the series page.
              </small>
            </div>
          )}
          <label className="timezone-field">
            Time zone
            <select name="timezone" defaultValue={defaultTimezone ?? "America/New_York"}>
              <option value="America/New_York">Eastern (America/New_York)</option>
              <option value="America/Chicago">Central (America/Chicago)</option>
              <option value="America/Denver">Mountain (America/Denver)</option>
              <option value="America/Los_Angeles">Pacific (America/Los_Angeles)</option>
              <option value="UTC">UTC</option>
            </select>
          </label>
        </fieldset>

        <fieldset>
          <legend>What</legend>
          <div className="form-grid">
            <label className="span-all">
              Name
              <input name="title" required maxLength={120} placeholder="Thursday game night" />
            </label>
            <KindSelect value={kind} onChange={setKind} />
            <GameField placeholder={EVENT_KIND_PRESETS[kind].defaultGameSystem} />
            {!EVENT_KIND_PRESETS[kind].switches.requiresTableAssignment ? <CapacityField /> : null}
          </div>
        </fieldset>

        <fieldset>
          <legend>Where</legend>
          <div className="form-grid">
            {hasGuilds ? (
              <label>
                Server
                <select name="guildId" value={selectedGuildId} onChange={(e) => setSelectedGuildId(e.target.value)}>
                  {authorizedGuilds.map((g) => (
                    <option key={g.guildId} value={g.guildId}>
                      {g.name ?? g.guildId}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <input type="hidden" name="guildId" value={selectedGuildId} />
            )}
            <label>
              Discord channel
              {channels.length > 0 ? (
                <select name="channelId" value={selectedChannelId} onChange={(e) => setSelectedChannelId(e.target.value)}>
                  {channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  name="channelId"
                  defaultValue={defaultChannelId}
                  onChange={(e) => setSelectedChannelId(e.target.value.trim())}
                  pattern="^\d{17,20}$"
                  title="Discord channel IDs are numeric and usually 17–20 digits."
                  placeholder={channelsLoading ? "Loading channels…" : "Channel ID"}
                />
              )}
              {channels.length === 0 && !channelsLoading ? (
                <small className="muted">Artemis couldn't list channels. Paste the channel ID instead.</small>
              ) : null}
            </label>
          </div>
        </fieldset>

        <details className="more-options">
          <summary>Picture and description</summary>
          <div className="form-grid">
            <label className="span-all">
              Picture URL
              <input name="imageUrl" type="url" placeholder="https://example.com/event-poster.png" />
            </label>
            <label className="span-all">
              Description
              <textarea name="description" maxLength={2000} rows={3} />
            </label>
          </div>
        </details>

        {/* Signup settings are sent only when opened, as before. */}
        <details
          className="more-options"
          open={signupOptionsExpanded}
          onToggle={(e) => setSignupOptionsExpanded(e.currentTarget.open)}
        >
          <summary>Signup settings</summary>
          {signupOptionsExpanded ? <KindSettingsFields key={kind} kind={kind} /> : null}
        </details>

        <div className="form-actions">
          <button className="button" type="submit" disabled={pending}>
            {isRecurring ? <CalendarRange size={16} aria-hidden /> : <CalendarPlus size={16} aria-hidden />}
            {pending
              ? isRecurring ? "Creating series…" : "Creating…"
              : isRecurring ? "Create series" : "Create event"}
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
