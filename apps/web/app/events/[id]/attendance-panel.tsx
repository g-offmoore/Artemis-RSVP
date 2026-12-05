"use client";

import { useActionState } from "react";
import { humanize } from "../../../src/lib/labels";
import { confirmAttendanceAction, ActionState } from "../../actions";

const emptyState: ActionState = { ok: false, message: "" };

const ATTENDANCE_STATUSES = ["ATTENDED", "NO_SHOW", "EXCUSED", "WALK_IN", "UNKNOWN"] as const;

type Participant = {
  id: string;
  displayName: string;
  signupRole?: string;
  confirmationStatus: string;
};

export function AttendancePanel({
  eventId,
  participants,
  isLocked,
}: {
  eventId: string;
  participants: Participant[];
  isLocked: boolean;
}) {
  const [state, action, pending] = useActionState(confirmAttendanceAction, emptyState);
  if (!isLocked) {
    return (
      <div className="empty-state-card">
        <h3>Attendance opens after seating is locked</h3>
        <p>Lock seating from the Seating tab. On the day, mark who came here.</p>
      </div>
    );
  }

  return (
    <section>
      <div className="section-heading">
        <div>
          <h3>Who came?</h3>
          <p>Everyone starts as Attended. Change the ones who didn't, then save.</p>
        </div>
      </div>
      <form action={action}>
          <input type="hidden" name="eventId" value={eventId} />
          <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {participants.map((p) => (
                <tr key={p.id}>
                  <td>
                    <input type="hidden" name="participantId" value={p.id} />
                    {p.displayName}
                  </td>
                  <td>{humanize(p.signupRole ?? "PLAYER")}</td>
                  <td>
                    <select
                      name={`status_${p.id}`}
                      defaultValue={
                        p.confirmationStatus === "ATTENDED" ||
                        p.confirmationStatus === "NO_SHOW" ||
                        p.confirmationStatus === "EXCUSED" ||
                        p.confirmationStatus === "WALK_IN"
                          ? p.confirmationStatus
                          : "ATTENDED"
                      }
                    >
                      {ATTENDANCE_STATUSES.map((s) => (
                        <option key={s} value={s}>{s === "NO_SHOW" ? "No-show" : s === "WALK_IN" ? "Walk-in" : humanize(s)}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      name={`notes_${p.id}`}
                      placeholder="Optional note"
                      style={{ width: "100%" }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {state.message && (
            <p className={state.ok ? "form-message ok" : "form-message error"} role="status">{state.message}</p>
          )}
          <button type="submit" disabled={pending} className="button" style={{ marginTop: "0.75rem" }}>
            {pending ? "Saving…" : "Save attendance"}
          </button>
        </form>
    </section>
  );
}
