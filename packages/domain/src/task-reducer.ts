/**
 * Pure event-sourced reducer for task projections.
 *
 * Every mutation appends a domain event and derives the next projection from
 * it. The reducer never performs I/O and never calls a provider adapter — it
 * only applies facts (events) to the current state.
 *
 * State and transition rules (from the system design):
 *  - User creates task              → OPEN
 *  - session.started                → IN_PROGRESS (unless manually locked)
 *  - session.input_requested        → stay IN_PROGRESS; create Inbox item
 *  - session.completed              → REVIEW (unless manually locked)
 *  - task.moved                     → manual status change; record override
 *  - inbox.answered                 → mark Inbox item answered/dismissed
 *
 * Auto transitions are ignored while an explicit manual lock is active for the
 * matching session. Completing a follow-up session always clears that lock and
 * moves the task to Review.
 */

import {
  Task,
  TaskEvent,
  TaskEventActor,
  TaskEventBase,
  TaskEventPayloads,
  TaskEventType,
  TaskProjection,
  Session,
  InboxItem,
  TASK_STATUS_ORDER,
} from './types.js'


const ISO_NOW = (): string => new Date().toISOString()

function cloneTask(task: Task): Task {
  return { ...task }
}

function cloneSession(session: Session): Session {
  return { ...session }
}

function cloneInboxItem(item: InboxItem): InboxItem {
  return { ...item }
}

function cloneProjection(state: TaskProjection): TaskProjection {
  return {
    task: state.task ? cloneTask(state.task) : null,
    sessions: state.sessions.map(cloneSession),
    inboxItems: state.inboxItems.map(cloneInboxItem),
  }
}

function findSession(state: TaskProjection, sessionId: string): Session | undefined {
  return state.sessions.find((s) => s.id === sessionId)
}

/** Apply a single domain event to a projection and return the next projection. */
export function applyTaskEvent(
  state: TaskProjection,
  event: TaskEvent
): TaskProjection {
  const next = cloneProjection(state)

  switch (event.type) {
    case 'task.created': {
      if (next.task) {
        throw new Error(`Task ${event.taskId} already exists`)
      }
      next.task = {
        id: event.taskId,
        title: event.payload.title,
        description: event.payload.description ?? '',
        status: 'OPEN',
        provider: event.payload.provider,
        activeSessionId: null,
        manualStateLock: null,
        createdAt: event.occurredAt,
        updatedAt: event.occurredAt,
      }
      break
    }
    case 'session.started': {
      if (!next.task) {
        throw new Error(`No task ${event.taskId} to start a session on`)
      }
      const existing = findSession(next, event.sessionId!)
      if (!existing) {
        next.sessions.push({
          id: event.sessionId!,
          taskId: event.taskId,
          provider: event.payload.provider,
          providerSessionId: event.payload.providerSessionId ?? null,
          state: 'running',
          workspacePath: event.payload.workspacePath,
          startedAt: event.occurredAt,
          finishedAt: null,
          exitCode: null,
        })
      } else {
        existing.state = 'running'
        existing.startedAt = existing.startedAt ?? event.occurredAt
        existing.finishedAt = null
        existing.exitCode = null
      }
      // Auto-transition to IN_PROGRESS unless this session is manually locked.
      if (next.task.manualStateLock !== event.sessionId) {
        next.task.status = 'IN_PROGRESS'
      }
      next.task.activeSessionId = event.sessionId
      next.task.updatedAt = event.occurredAt
      break
    }


    case 'session.input_requested': {
      if (!next.task) {
        throw new Error(`No task ${event.taskId} to attach an inbox item to`)
      }
      // Stay in IN_PROGRESS; surface the request in the Inbox.
      if (next.task.status === 'OPEN') {
        next.task.status = 'IN_PROGRESS'
      }
      next.task.updatedAt = event.occurredAt
      next.inboxItems.push({
        id: event.payload.inboxItemId,
        taskId: event.taskId,
        sessionId: event.sessionId,
        kind: event.payload.kind,
        payload: event.payload.payload,
        state: 'open',
        createdAt: event.occurredAt,
        answeredAt: null,
      })
      break
    }

    case 'session.completed': {
      const session = findSession(next, event.sessionId!)
      if (session) {
        session.state = 'completed'
        session.finishedAt = event.occurredAt
        session.exitCode = event.payload.exitCode ?? null
      }
      if (!next.task) {
        throw new Error(`No task ${event.taskId} to complete a session on`)
      }
      // A completed follow-up always clears the manual lock and moves to Review.
      next.task.manualStateLock = null
      if (next.task.activeSessionId === event.sessionId) {
        next.task.status = 'REVIEW'
      }
      next.task.updatedAt = event.occurredAt
      break
    }

    case 'task.moved': {
      if (!next.task) {
        throw new Error(`No task ${event.taskId} to move`)
      }
      const target = event.payload.status
      if (!TASK_STATUS_ORDER.includes(target)) {
        throw new Error(`Unknown task status ${target}`)
      }
      next.task.status = target
      next.task.updatedAt = event.occurredAt
      break
    }

    case 'inbox.answered': {
      const item = next.inboxItems.find((i) => i.id === event.payload.inboxItemId)
      if (item) {
        item.state = event.payload.state
        item.answeredAt = event.occurredAt
      }
      break
    }

    default: {
      throw new Error(`Unsupported task event type ${(event as TaskEvent).type}`)
    }
  }

  return next
}

/**
 * Factory for domain events. Generates a UUID, stamps the occurrence time and
 * returns a fully typed TaskEvent.
 */
export function makeEvent<K extends TaskEventType>(
  input: {
    taskId: string
    sessionId?: string | null
    type: K
    actor: TaskEventActor
    payload: TaskEventPayloads[K]
    occurredAt?: string
  }
): TaskEventBase<K, TaskEventPayloads[K]> {
  return {
    id: crypto.randomUUID(),
    taskId: input.taskId,
    sessionId: input.sessionId ?? null,
    type: input.type,
    actor: input.actor,
    payload: input.payload,
    occurredAt: input.occurredAt ?? ISO_NOW(),
  }
}

export { applyTaskEvent as reducer }
