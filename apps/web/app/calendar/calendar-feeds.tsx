"use client";

import { useActionState, useState } from "react";
import {
  ActionState,
  CalendarFeedActionState,
  createCalendarFeedAction,
  revokeAllPersonalFeedsAction,
  revokeCalendarFeedAction,
} from "../actions";
import type { CalendarFeedList } from "../../src/lib/artemis-api";
import { formatDate, formatDateTime } from "../../src/lib/format";

const emptyState: ActionState = { ok: false, message: "" };
const emptyCreateState: CalendarFeedActionState = { ok: false, message: "" };

// P04: staff manage public calendar subscriptions. A link is shown once,
// right after it is made; afterwards only its label and use are listed.
export function CalendarFeeds({
  list,
  series,
  timeZone,
}: {
  list: CalendarFeedList;
  series: { id: string; name: string }[];
  timeZone: string;
}) {
  const [created, createAction, creating] = useActionState(createCalendarFeedAction, emptyCreateState);
  const [revoked, revokeAction, revoking] = useActionState(revokeCalendarFeedAction, emptyState);
  const [revokedAll, revokeAllAction, revokingAll] = useActionState(revokeAllPersonalFeedsAction, emptyState);
  const [scope, setScope] = useState<"GUILD" | "SERIES">("GUILD");

  return (
    <section className="section-panel" id="calendar-feeds">
      <h2>Calendar subscriptions</h2>
      <p className="muted">
        A subscription link lets anyone add this server&apos;s posted events to Google Calendar, Apple Calendar or
        Outlook. It shows titles, times, descriptions and the Discord post link, never who signed up. Calendar apps
        check the link on their own schedule (often every few hours), and it is one-way: changes made in a calendar app
        do not reach Artemis.
      </p>

      <form action={createAction} className="feed-form">
        <div className="field">
          <label htmlFor="feed-scope">Events</label>
          <select
            id="feed-scope"
            name="scope"
            value={scope}
            onChange={(e) => setScope(e.target.value === "SERIES" ? "SERIES" : "GUILD")}
          >
            <option value="GUILD">All posted events</option>
            <option value="SERIES" disabled={!series.length}>
              One series
            </option>
          </select>
        </div>
        {scope === "SERIES" && (
          <div className="field">
            <label htmlFor="feed-series">Series</label>
            <select id="feed-series" name="seriesId" required>
              {series.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="feed-label">Name (optional)</label>
          <input id="feed-label" name="label" maxLength={80} placeholder="Shown as the calendar's name" />
        </div>
        <button className="button" type="submit" disabled={creating}>
          {creating ? "Creating…" : "Create link"}
        </button>
        {created.message && <p className={created.ok ? "form-message ok" : "form-message error"}>{created.message}</p>}
        {created.url && (
          <div className="field">
            <label htmlFor="feed-url">Subscription link</label>
            <input id="feed-url" readOnly value={created.url} onFocus={(e) => e.currentTarget.select()} />
            <small className="muted">
              Apple devices: <a href={created.webcalUrl}>open in Calendar</a>
            </small>
          </div>
        )}
      </form>

      <h3>Active links</h3>
      {list.feeds.length === 0 ? (
        <p className="muted">No subscription links yet.</p>
      ) : (
        <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Events</th>
              <th>Created</th>
              <th>Last checked</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.feeds.map((feed) => (
              <tr key={feed.id}>
                <td>{feed.label || "Untitled"}</td>
                <td>{feed.scope === "SERIES" ? `Series: ${feed.seriesName ?? "removed"}` : "All posted events"}</td>
                <td>{formatDate(feed.createdAt, timeZone)}</td>
                <td>{feed.lastAccessedAt ? formatDateTime(feed.lastAccessedAt, timeZone) : "Never"}</td>
                <td>
                  <form action={revokeAction}>
                    <input type="hidden" name="feedId" value={feed.id} />
                    <button className="button secondary small" type="submit" disabled={revoking}>
                      Turn off
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      {revoked.message && <p className={revoked.ok ? "form-message ok" : "form-message error"}>{revoked.message}</p>}

      <h3>Personal links</h3>
      <p className="muted">
        Members make their own private links from the &quot;Calendar link&quot; button in their signup panel.{" "}
        {list.personalCount} active. Turning them all off is for emergencies, such as links being shared publicly.
      </p>
      <form action={revokeAllAction}>
        <button className="button danger" type="submit" disabled={revokingAll || list.personalCount === 0}>
          Turn off all personal links
        </button>
      </form>
      {revokedAll.message && <p className={revokedAll.ok ? "form-message ok" : "form-message error"}>{revokedAll.message}</p>}
    </section>
  );
}
