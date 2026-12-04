import { artemisApi, EventTemplateSummary } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";
import { TemplateList } from "./template-list";

export default async function TemplatesPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const templates = await artemisApi<EventTemplateSummary[]>(`/api/v1/event-templates?guildId=${guildId}`, {
    guildId,
  }).catch(() => [] as EventTemplateSummary[]);

  return (
    <section className="section-panel" aria-labelledby="templates-heading">
      <div className="section-heading">
        <div>
          <h1 id="templates-heading">Templates</h1>
          <p className="muted">
            Saved event setups. Use one to make a draft event, then check it and publish. To add a template, open an
            event and use Copy event.
          </p>
        </div>
      </div>
      <TemplateList templates={templates} timeZone={process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York"} />
    </section>
  );
}
