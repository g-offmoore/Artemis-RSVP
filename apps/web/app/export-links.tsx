import { Download } from "lucide-react";

// Q06: CSV downloads for an event or series. Seating preferences and
// attendance notes are never included.
export function ExportLinks({ scope, id }: { scope: "eventId" | "seriesId"; id: string }) {
  const href = (kind: string) => `/api/exports?kind=${kind}&${scope}=${encodeURIComponent(id)}`;
  return (
    <section className="section-panel" aria-labelledby={`export-${id}`}>
      <div className="section-heading">
        <div>
          <h2 id={`export-${id}`}>Export</h2>
          <p className="muted">CSV files for spreadsheets. Seating preferences and attendance notes are left out.</p>
        </div>
      </div>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        {[
          ["signups", "Signups"],
          ["seating", "Seating"],
          ["attendance", "Attendance"],
        ].map(([kind, label]) => (
          <a key={kind} className="button secondary" href={href(kind)} download>
            <Download size={16} />
            {label}
          </a>
        ))}
      </div>
    </section>
  );
}
