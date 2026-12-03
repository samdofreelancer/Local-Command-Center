/**
 * Provider-neutral domain model for the Local Task Command Center.
 *
 * These types are shared between the daemon, adapters and (via the API
 * contract) the web UI. No CLI-specific logic lives here.
 */

export type TaskStatus = 'OPEN' | 'IN_PROGRESS' | 'REVIEW' | 'DONE'

export const TASK_STATUS_ORDER: TaskStatus[] = ['OPEN', 'IN_PROGRESS', 'REVIEW', 'DONE']

export interface Task {
  id: string
  title: string
  description: string
  status: TaskStatus
  provider: string
  activeSessionId: string | null
  /** sessionId that currently holds an explicit manual state lock, or null */
  manualStateLock: string | null
  createdAt: string
  updatedAt: string
}

export interface Session {
  id: string
  taskId: string
  provider: string
  providerSessionId: string | null
  state: 'starting' | 'running' | 'completed' | 'failed' | 'unknown'
  workspacePath: string
  startedAt: string | null
  finishedAt: string | null
  exitCode: number | null
}

export type InboxKind = 'permission' | 'decision' | 'question' | 'error'

export interface InboxItem {
  id: string
  taskId: string
  sessionId: string | null
  kind: InboxKind
  payload: unknown
  state: 'open' | 'answered' | 'dismissed'
  createdAt: string
  answeredAt: string | null
}

export type TaskEventType =
  | 'task.created'
  | 'session.started'
  | 'session.input_requested'
  | 'session.completed'
  | 'task.moved'
  | 'inbox.answered'

export type TaskEventActor = 'user' | 'system' | 'adapter'

export interface TaskEventPayloads {
  'task.created': {
    title: string
    description?: string
    provider: string
  }
  'session.started': {
    sessionId: string
    provider: string
    providerSessionId?: string
    workspacePath: string
  }
  'session.input_requested': {
    sessionId: string
    inboxItemId: string
    kind: InboxKind
    payload: unknown
  }
  'session.completed': {
    sessionId: string
    exitCode?: number
  }
  'task.moved': {
    status: TaskStatus
  }
  'inbox.answered': {
    inboxItemId: string
    state: 'answered' | 'dismissed'
    response?: unknown
  }
}

export interface TaskEventBase<K extends TaskEventType, P> {
  id: string
  taskId: string
  sessionId: string | null
  type: K
  actor: TaskEventActor
  payload: P
  occurredAt: string
}

/** Discriminated union of all domain events. Switching on `type` narrows `payload`. */
export type TaskEvent = {
  [K in TaskEventType]: TaskEventBase<K, TaskEventPayloads[K]>
}[TaskEventType]

export interface TaskProjection {
  task: Task | null
  sessions: Session[]
  inboxItems: InboxItem[]
}

export interface NewTaskInput {
  title: string
  description?: string
  provider: string
}

export interface NewSessionInput {
  provider: string
  providerSessionId?: string
  workspacePath: string
}

export interface MoveTaskInput {
  status: TaskStatus
}

export interface AnswerInboxInput {
  state: 'answered' | 'dismissed'
  response?: unknown
}
