import Link from "next/link";
import type { SetupCheck } from "../../src/lib/artemis-api";
import { StatusTag } from "../ui/status-tag";

// Q07 setup check, now at the top of Settings. Each problem links to where
// it gets fixed: a section below, or a short note on what to change in Discord.
const FIX: Record<string, { href: string; label: string } | { note: string }> = {
  timezone: { href: "#defaults", label: "Set the time zone" },
  "event-channel": { href: "#defaults", label: "Pick the event channel" },
  "configured-roles": { href: "#roles", label: "Untick deleted roles" },
  "admin-roles": { href: "#roles", label: "Choose admin roles" },
  "staff-roles": { href: "#roles", label: "Choose staff roles" },
  "host-roles": { href: "#roles", label: "Choose GM roles" },
  "create-events": { href: "#discord-events", label: "Discord events setting" },
  pins: { note: "In Discord, give Artemis Manage Messages in the event channel." },
  "manage-roles": { note: "In Discord: Server Settings → Roles → Artemis → turn on Manage Roles." },
  "role-position": { note: "In Discord: Server Settings → Roles, drag Artemis above the roles it hands out." },
  "staff-command": { note: "In Discord: Server Settings → Integrations → Artemis, limit /event to staff." },
  "test-event": { href: "/#create-event", label: "Create a test event" },
};

const TONE = { ok: "ok", warn: "warn", fail: "danger" } as const;
const WORD = { ok: "Ready", warn: "Check", fail: "Fix" } as const;

export function SetupChecklist({ checks, error }: { checks: SetupCheck[]; error?: boolean }) {
  const failing = checks.filter((c) => c.status === "fail").length;
  const warnings = checks.filter((c) => c.status === "warn").length;
  // Problems first, then the rest in their original order.
  const order = { fail: 0, warn: 1, ok: 2 };
  const sorted = [...checks].sort((a, b) => order[a.status] - order[b.status]);

  return (
    <section id="setup" className="subsection first" aria-labelledby="setup-heading">
      <div className="section-heading">
        <h2 id="setup-heading">Setup check</h2>
        <span role="status" className="muted">
          {error
            ? ""
            : failing === 0 && warnings === 0
              ? "Everything looks ready."
              : [failing ? `${failing} to fix` : "", warnings ? `${warnings} to look at` : ""].filter(Boolean).join(", ") + "."}
        </span>
      </div>
      {error ? (
        <p className="notice" data-tone="warn">Couldn&apos;t reach Discord to check setup. Reload in a minute.</p>
      ) : (
        <ul className="readiness checklist">
          {sorted.map((c) => {
            const fix = c.status === "ok" ? null : FIX[c.id];
            return (
              <li key={c.id + c.label}>
                <span className="what">
                  <StatusTag tone={TONE[c.status]}>{WORD[c.status]}</StatusTag>
                  {c.label}
                </span>
                {c.status !== "ok" && c.detail ? <span className="why">{c.detail}</span> : null}
                {fix && "href" in fix ? (
                  fix.href.startsWith("#") ? <a href={fix.href}>{fix.label}</a> : <Link href={fix.href}>{fix.label}</Link>
                ) : fix ? (
                  <span className="why">{fix.note}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
