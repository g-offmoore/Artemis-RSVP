import type { Stage } from "../../src/lib/event-stages";

/**
 * The event's route. Done stages sit in shade, the current stage is lit, and
 * a solid "Now" line (the terminator) divides them. Upcoming stages carry a
 * dashed rule, cancelled ones are struck: the state reads without color.
 */
export function StageTimeline({ stages, details }: { stages: Stage[]; details: Partial<Record<Stage["id"], string>> }) {
  const nowIndex = stages.findIndex((s) => s.state === "current");
  return (
    <ol className="stages" aria-label="Event progress">
      {stages.map((stage, i) => (
        <li
          key={stage.id}
          className="stage"
          data-state={stage.state}
          data-now={i === nowIndex ? "" : undefined}
          aria-current={stage.state === "current" ? "step" : undefined}
        >
          {i === nowIndex ? <span className="now-flag">NOW</span> : null}
          <strong>{stage.label}</strong>
          <span>
            {stage.state === "done" ? <span className="visually-hidden">Done: </span> : null}
            {details[stage.id] ?? ""}
          </span>
        </li>
      ))}
    </ol>
  );
}
