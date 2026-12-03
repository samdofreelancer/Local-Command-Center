/**
 * Task service: applies domain events to SQLite projections transactionally.
 *
 * Every mutation appends an immutable event to `task_events` and updates the
 * `tasks`/`sessions`/`inbox_items` projections in the SAME transaction. The
 * transition logic itself lives in `@command-center/domain` (applyTaskEvent);
 * this layer owns persistence, dedup by provider event id, and SSE publishing.
 */

import { type SqlJsDB } from './db.js'
import {
  applyTaskEvent,
  makeEvent,
  type AnswerInboxInput,
  type MoveTaskInput,
  type NewSessionInput,
  type NewTaskInput,
  type TaskEvent,
  type TaskProjection,
} from '@command-center/domain'
import { type ProviderObservation } from '@command-center/adapters'
import {
  getProjection,
  getTask,
  getTaskIdForSession,
  insertTaskEvent,
  listTasks,
  providerEventProcessed,
  replaceInboxItems,
  replaceSessions,
  writeTask,
} from './task-repository.js'

export type PublishFn = (event: TaskEvent) => void

export interface TaskServiceDeps {
  db: SqlJsDB
  publish?: PublishFn
}

export class TaskService {
  private readonly db: SqlJsDB
  private readonly publish: PublishFn

  constructor(deps: TaskServiceDeps) {
    this.db = deps.db
    this.publish = deps.publish ?? (() => {})
  }

  /** Create a new task in OPEN state. Returns the task id. */
  createTask(input: NewTaskInput): string {
    const taskId = crypto.randomUUID()
    const now = new Date().toISOString()
    const event = makeEvent({
      taskId,
      type: 'task.created',
      actor: 'user',
      payload: { title: input.title, description: input.description, provider: input.provider },
      occurredAt: now,
    })
    const projection = this.mutate(taskId, event, null)
    return projection.task!.id
  }

  /** Start (or resume) a session for a task, moving it to IN_PROGRESS. */
  startSession(taskId: string, input: NewSessionInput): string {
    const sessionId = crypto.randomUUID()
    const now = new Date().toISOString()
    const event = makeEvent({
      taskId,
      sessionId,
      type: 'session.started',
      actor: 'user',
      payload: {
        sessionId,
        provider: input.provider,
        providerSessionId: input.providerSessionId,
        workspacePath: input.workspacePath,
      },
      occurredAt: now,
    })
    this.mutate(taskId, event, null)
    return sessionId
  }

  /**
   * Record a provider observation (fact from a CLI adapter).
   *
   * Duplicate provider events are de-duplicated by provider event id and never
   * create duplicate inbox items or repeat a transition.
   */
  recordProviderObservation(sessionId: string, observation: ProviderObservation): void {
    if (providerEventProcessed(this.db, observation.providerEventId ?? null)) {
      return
    }

    const taskId = getTaskIdForSession(this.db, sessionId)
    if (!taskId) {
      // The MVP only manages sessions it launched/resumed itself.
      return
    }

    const now = new Date().toISOString()
    let event: TaskEvent
    switch (observation.kind) {
      case 'session.started': {
        event = makeEvent({
          taskId,
          sessionId,
          type: 'session.started',
          actor: 'adapter',
          payload: {
            sessionId,
            provider: 'opencode',
            providerSessionId: observation.providerSessionId ?? undefined,
            workspacePath: '',
          },
          occurredAt: now,
        })
        break
      }
      case 'session.input_requested': {
        event = makeEvent({
          taskId,
          sessionId,
          type: 'session.input_requested',
          actor: 'adapter',
          payload: {
            sessionId,
            inboxItemId: crypto.randomUUID(),
            kind: observation.requestKind ?? 'decision',
            payload: observation.payload,
          },
          occurredAt: now,
        })
        break
      }
      case 'session.completed': {
        event = makeEvent({
          taskId,
          sessionId,
          type: 'session.completed',
          actor: 'adapter',
          payload: { sessionId },
          occurredAt: now,
        })
        break
      }
      case 'session.error': {
        event = makeEvent({
          taskId,
          sessionId,
          type: 'session.input_requested',
          actor: 'adapter',
          payload: {
            sessionId,
            inboxItemId: crypto.randomUUID(),
            kind: 'error',
            payload: observation.payload,
          },
          occurredAt: now,
        })
        break
      }
    }
    this.mutate(taskId, event, observation.providerEventId ?? null)
  }

  /** Manual Kanban move. Does not approve or dismiss any open Inbox item. */
  moveTask(taskId: string, input: MoveTaskInput): void {
    const now = new Date().toISOString()
    const event = makeEvent({
      taskId,
      type: 'task.moved',
      actor: 'user',
      payload: { status: input.status },
      occurredAt: now,
    })
    this.mutate(taskId, event, null)
  }

  /** Answer or dismiss an Inbox item. */
  answerInbox(itemId: string, input: AnswerInboxInput): void {
    const taskId = this.findTaskIdForInbox(itemId)
    if (!taskId) {
      return
    }
    const now = new Date().toISOString()
    const event = makeEvent({
      taskId,
      type: 'inbox.answered',
      actor: 'user',
      payload: { inboxItemId: itemId, state: input.state, response: input.response },
      occurredAt: now,
    })
    this.mutate(taskId, event, null)
  }

  /** All tasks, most recently updated first (UI groups them by status). */
  listBoard(): ReturnType<typeof listTasks> {
    return listTasks(this.db)
  }

  getTask(taskId: string) {
    return getTask(this.db, taskId)
  }

  listInbox(taskId?: string) {
    const items = taskId ? this.inboxItemsFor(taskId) : this.allInboxItems()
    return items
  }

  private inboxItemsFor(taskId: string) {
    return getProjection(this.db, taskId).inboxItems
  }

  private allInboxItems() {
    return listTasks(this.db).flatMap((t) => this.inboxItemsFor(t.id))
  }

  private findTaskIdForInbox(itemId: string): string | null {
    const row = this.db
      .prepare('SELECT task_id FROM inbox_items WHERE id = ? LIMIT 1')
      .bind([itemId])
      .get() as [string] | undefined
    return row ? row[0] : null
  }

  /**
   * Apply one event to the task's projection and persist both the event and
   * the new projection in a single transaction, then publish.
   */
  private mutate(taskId: string, event: TaskEvent, providerEventId: string | null): TaskProjection {
    const current = getProjection(this.db, taskId)
    const next = applyTaskEvent(current, event)

    const txn = () => {
      insertTaskEvent(
        this.db,
        event.id,
        taskId,
        event.sessionId,
        event.type,
        event.actor,
        event.payload,
        event.occurredAt,
        providerEventId
      )
      if (next.task) {
        writeTask(this.db, next.task)
      }
      replaceSessions(this.db, taskId, next.sessions)
      replaceInboxItems(this.db, taskId, next.inboxItems)
    }
    txn()

    this.publish(event)
    return next
  }
}
