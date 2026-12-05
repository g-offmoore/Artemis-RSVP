import { artemisApi, EventTemplateSummary } from "../../src/lib/artemis-api";
import { requireSession } from "../../src/lib/auth";
import { TemplateList } from "./template-list";

export const metadata = { title: "Templates" };

export default async function TemplatesPage() {
  const session = await requireSession();
  const guildId = session.activeGuildId;
  const templates = await artemisApi<EventTemplateSummary[]>(`/api/v1/event-templates?guildId=${guildId}`, {
    guildId,
  }).catch(() => [] as EventTemplateSummary[]);

  return (
    <>
      <section className="page-title">
        <div>
          <h1>Templates</h1>
          <p>
            Saved event setups. Pick a date and time to make a draft from one, then check it and post. To save a new
            template, open an event and use Copy event in Details &amp; settings.
          </p>
        </div>
      </section>
      <TemplateList templates={templates} timeZone={process.env.ARTEMIS_EVENT_TIME_ZONE ?? "America/New_York"} />
    </>
  );
}
