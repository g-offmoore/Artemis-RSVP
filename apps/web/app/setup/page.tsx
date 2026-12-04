import Link from "next/link";
import { artemisApi, SetupCheck } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";

const ICON: Record<SetupCheck["status"], string> = { ok: "✅", warn: "⚠️", fail: "❌" };

// Q07: one page that says whether Artemis is ready in this server, and what
// to fix. Read-only: nothing here changes Discord.
export default async function SetupPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const result = await artemisApi<{ checks: SetupCheck[] }>(`/api/v1/guilds/${encodeURIComponent(guildId)}/setup-check`, {
    guildId,
  }).catch((error: unknown) => ({ error: String(error) }));

  const checks = "checks" in result ? result.checks : [];
  const failing = checks.filter((c) => c.status === "fail").length;
  const warnings = checks.filter((c) => c.status === "warn").length;

  return (
    <>
      <nav className="breadcrumbs" aria-label="Breadcrumb">
        <Link href="/">Dashboard</Link>
        <span>/</span>
        <span>Setup</span>
      </nav>
      <section className="page-title">
        <h1>Setup check</h1>
        <p className="muted">
          What Artemis can do in this server right now. Fix anything marked ❌, then reload this page. Defaults like the
          event channel, time zone and roles are in <Link href="/settings">Settings</Link>.
        </p>
      </section>

      {"error" in result ? (
        <p className="form-message error">Couldn&apos;t reach Discord to check setup. Try again in a minute.</p>
      ) : (
        <section className="section-panel">
          <p role="status">
            {failing === 0 && warnings === 0
              ? "Everything looks ready."
              : `${failing} to fix, ${warnings} to look at.`}
          </p>
          <table className="table">
            <tbody>
              {checks.map((c) => (
                <tr key={c.id}>
                  <td aria-label={c.status} style={{ width: "2rem" }}>
                    {ICON[c.status]}
                  </td>
                  <th scope="row">{c.label}</th>
                  <td>{c.detail ?? (c.status === "ok" ? "OK" : "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
