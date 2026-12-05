import { formatDateTime } from "../../../src/lib/format";

// Q03: staff view of seats offered from the waitlist after seating locked.

export type WaitlistOfferRow = {
  id: string;
  discordUserId: string;
  partySize: number;
  status: "PENDING" | "CLAIMED" | "DECLINED" | "EXPIRED" | "INVALIDATED";
  expiresAt: string;
  notifiedAt: string | null;
  lastError: string | null;
  reason: string | null;
  createdAt: string;
  eventTable: { title: string };
};

const LABEL: Record<WaitlistOfferRow["status"], string> = {
  PENDING: "Waiting for an answer",
  CLAIMED: "Claimed",
  DECLINED: "Said no",
  EXPIRED: "Ran out of time",
  INVALIDATED: "Withdrawn",
};

export function WaitlistOffersPanel({
  offers,
  timeZone,
  names = {},
}: {
  offers: WaitlistOfferRow[];
  timeZone: string;
  /** Discord user ID to display name, from the event's signups. */
  names?: Record<string, string>;
}) {
  return (
    <section className="subsection" aria-labelledby="waitlist-offers-heading">
      <h2 id="waitlist-offers-heading">Seats offered from the waitlist</h2>
      <p className="muted">
        When a seat opens after seating is locked, Artemis offers it by DM to the oldest waiting signup that fits, with 30
        minutes to claim it. Nobody who already has a seat is moved.
      </p>
      {offers.length === 0 ? (
        <p className="muted">No offers yet.</p>
      ) : (
        <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Who</th>
              <th>Group</th>
              <th>Status</th>
              <th>Offered</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {offers.map((o) => (
              <tr key={o.id}>
                <td>
                  {names[o.discordUserId] ?? <code>{o.discordUserId}</code>}
                  {o.partySize > 1 ? ` +${o.partySize - 1}` : ""}
                </td>
                <td>{o.eventTable.title}</td>
                <td>
                  {LABEL[o.status]}
                  {o.status === "PENDING" ? ` (until ${formatDateTime(o.expiresAt, timeZone)})` : ""}
                </td>
                <td>{formatDateTime(o.createdAt, timeZone)}</td>
                <td>
                  {o.status === "PENDING" && !o.notifiedAt && o.lastError ? `DM failed: ${o.lastError}` : (o.reason ?? "")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </section>
  );
}
