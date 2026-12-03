import { describe, expect, it } from "vitest";
import { applyTaskEvent, type TaskEvent, type TaskProjection } from "../src/index.js";

const task: TaskProjection = {
  id: "task-1",
  title: "Design adapter API",
  status: "OPEN",
  provider: "opencode",
  activeSessionId: null,
  manualStateLock: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  updatedAt: "2026-12-03T00:00:00.000Z"
};

function event(type: TaskEvent["type"], payload: Record<string, unknown> = {}): TaskEvent {
  return {
    id: `event-${type}`,
    taskId: task.id,
    actor: "adapter",
    type,
    payload,
    occurredAt: "2026-12-03T00:01:00.000Z"
  } as TaskEvent;
}

describe("applyTaskEvent", () => {
  it("moves an open task to IN_PROGRESS when its session starts", () => {
    const result = applyTaskEvent(task, event("session.started", { sessionId: "session-1" }));

    expect(result.status).toBe("IN_PROGRESS");
    expect(result.activeSessionId).toBe("session-1");
  });

  it("keeps an in-progress task in place when input is requested", () => {
    const inProgress = applyTaskEvent(task, event("session.started", { sessionId: "session-1" }));
    const result = applyTaskEvent(inProgress, event("session.input_requested", { inboxItemId: "inbox-1" }));

    expect(result.status).toBe("IN_PROGRESS");
  });

  it("moves a completed session to REVIEW", () => {
    const inProgress = applyTaskEvent(task, event("session.started", { sessionId: "session-1" }));
    const result = applyTaskEvent(inProgress, event("session.completed", { sessionId: "session-1" }));

    expect(result.status).toBe("REVIEW");
    expect(result.activeSessionId).toBeNull();
  });

  it("records a manual move to DONE", () => {
    const result = applyTaskEvent(task, event("task.moved", { status: "DONE" }));

    expect(result.status).toBe("DONE");
  });

  it("returns a review task to IN_PROGRESS for a follow-up session", () => {
    const reviewTask = { ...task, status: "REVIEW" as const };
    const result = applyTaskEvent(reviewTask, event("session.started", { sessionId: "session-2" }));

    expect(result.status).toBe("IN_PROGRESS");
    expect(result.activeSessionId).toBe("session-2");
  });
});
