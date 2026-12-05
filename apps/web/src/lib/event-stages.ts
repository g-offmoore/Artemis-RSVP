// An event's route from draft to attendance. Done stages sit in shade, the
// current one is lit, and "Now" falls on the line between them.

export type StageId = "draft" | "posted" | "seating" | "event" | "attendance";
export type StageState = "done" | "current" | "upcoming" | "cancelled";
export type Stage = { id: StageId; label: string; state: StageState };

export type StageInput = {
  status: string;
  messageId?: string | null;
  assignmentLockedAt?: string | null;
  startAt: string;
  endAt?: string | null;
  seated: boolean;
  takesAttendance: boolean;
  now?: number;
};

export function eventStages(input: StageInput): { stages: Stage[]; current: StageId | null } {
  const now = input.now ?? Date.now();
  const end = new Date(input.endAt ?? input.startAt).getTime();
  const start = new Date(input.startAt).getTime();
  const finished = input.status === "COMPLETED" || input.status === "ARCHIVED";

  const plan: Array<{ id: StageId; label: string; done: boolean }> = [
    { id: "draft", label: "Draft", done: input.status !== "DRAFT" },
    { id: "posted", label: "Posted", done: Boolean(input.messageId) || finished },
  ];
  if (input.seated) {
    plan.push({ id: "seating", label: "Seating", done: Boolean(input.assignmentLockedAt) || finished });
  }
  plan.push({ id: "event", label: "Event", done: now >= start || finished });
  if (input.takesAttendance) {
    plan.push({ id: "attendance", label: "Attendance", done: finished });
  }

  if (input.status === "CANCELLED") {
    return { stages: plan.map((s) => ({ id: s.id, label: s.label, state: "cancelled" })), current: null };
  }

  // The first stage not yet done is where the event is now. Later stages can't
  // be done before it (a series event isn't "posted" just because it started).
  const currentIndex = plan.findIndex((s) => !s.done);
  const stages = plan.map((s, i) => ({
    id: s.id,
    label: s.label,
    state: (currentIndex === -1 || i < currentIndex ? "done" : i === currentIndex ? "current" : "upcoming") as StageState,
  }));

  // An event that ended with no attendance stage is simply over.
  if (currentIndex === -1 || (stages[currentIndex]?.id === "event" && now >= end)) {
    return { stages, current: currentIndex === -1 ? null : stages[currentIndex].id };
  }
  return { stages, current: stages[currentIndex].id };
}
