/**
 * SQL queries for task projections and the immutable event log.
 *
 * All functions assume the caller manages transactions. Rows are mapped from
 * sql.js arrays into domain types.
 */

import { type SqlJsDB } from './db.js'
import {
  type InboxItem,
  type Session,
  type Task,
  type TaskProjection,
} from '@command-center/domain'

function json(value: unknown): string {
  return JSON.stringify(value)
}

function parseJson(value: string | null): unknown {
  if (!value) {
    return null
  }
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

type SqlRow = unknown[]

function queryOne(db: SqlJsDB, sql: string, params: unknown[] = []): SqlRow | null {
  const stmt = db.prepare(sql)
  stmt.bind(params)
  const row = stmt.step() ? (stmt.get() as SqlRow) : null
  return row
}

function queryAll(db: SqlJsDB, sql: string, params: unknown[] = []): SqlRow[] {
  const stmt = db.prepare(sql)
  stmt.bind(params)
  const rows: SqlRow[] = []
  while (stmt.step()) {
    rows.push(stmt.get() as SqlRow)
  }
  return rows
}

export function getTask(db: SqlJsDB, id: string): Task | null {
  const row = queryOne(
    db,
    'SELECT id, title, description, status, provider, active_session_id, manual_state_lock, created_at, updated_at FROM tasks WHERE id = ?',
    [id]
  )
  if (!row) {
    return null
  }
  return {
    id: row[0] as string,
    title: row[1] as string,
    description: row[2] as string,
    status: row[3] as Task['status'],
    provider: row[4] as string,
    activeSessionId: row[5] as string | null,
    manualStateLock: row[6] as string | null,
    createdAt: row[7] as string,
    updatedAt: row[8] as string,
  }
}

export function getSessions(db: SqlJsDB, taskId: string): Session[] {
  const rows = queryAll(
    db,
    'SELECT id, task_id, provider, provider_session_id, state, workspace_path, started_at, finished_at, exit_code FROM sessions WHERE task_id = ? ORDER BY started_at',
    [taskId]
  )
  return rows.map((row) => ({
    id: row[0] as string,
    taskId: row[1] as string,
    provider: row[2] as string,
    providerSessionId: row[3] as string | null,
    state: row[4] as Session['state'],
    workspacePath: row[5] as string,
    startedAt: row[6] as string | null,
    finishedAt: row[7] as string | null,
    exitCode: row[8] as number | null,
  }))
}

export function getInboxItems(db: SqlJsDB, taskId: string): InboxItem[] {
  const rows = queryAll(
    db,
    'SELECT id, task_id, session_id, kind, payload, state, created_at, answered_at FROM inbox_items WHERE task_id = ? ORDER BY created_at',
    [taskId]
  )
  return rows.map((row) => ({
    id: row[0] as string,
    taskId: row[1] as string,
    sessionId: row[2] as string | null,
    kind: row[3] as InboxItem['kind'],
    payload: parseJson(row[4] as string),
    state: row[5] as InboxItem['state'],
    createdAt: row[6] as string,
    answeredAt: row[7] as string | null,
  }))
}

export function getProjection(db: SqlJsDB, taskId: string): TaskProjection {
  return {
    task: getTask(db, taskId),
    sessions: getSessions(db, taskId),
    inboxItems: getInboxItems(db, taskId),
  }
}

export function listTasks(db: SqlJsDB): Task[] {
  const rows = queryAll(
    db,
    'SELECT id, title, description, status, provider, active_session_id, manual_state_lock, created_at, updated_at FROM tasks ORDER BY updated_at DESC'
  )
  return rows.map((row) => ({
    id: row[0] as string,
    title: row[1] as string,
    description: row[2] as string,
    status: row[3] as Task['status'],
    provider: row[4] as string,
    activeSessionId: row[5] as string | null,
    manualStateLock: row[6] as string | null,
    createdAt: row[7] as string,
    updatedAt: row[8] as string,
  }))
}

export function providerEventProcessed(db: SqlJsDB, providerEventId: string | null): boolean {
  if (!providerEventId) {
    return false
  }
  const row = queryOne(
    db,
    'SELECT 1 FROM task_events WHERE provider_event_id = ? LIMIT 1',
    [providerEventId]
  )
  return row !== null
}

export function insertTaskEvent(db: SqlJsDB, eventId: string, taskId: string, sessionId: string | null, type: string, actor: string, payload: unknown, occurredAt: string, providerEventId: string | null): void {
  db.run(
    'INSERT OR IGNORE INTO task_events (id, task_id, session_id, type, actor, payload, occurred_at, provider_event_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [eventId, taskId, sessionId, type, actor, json(payload), occurredAt, providerEventId]
  )
}

export function writeTask(db: SqlJsDB, task: Task): void {
  db.run(
    `INSERT INTO tasks (id, title, description, status, provider, active_session_id, manual_state_lock, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title=excluded.title, description=excluded.description, status=excluded.status,
       provider=excluded.provider, active_session_id=excluded.active_session_id,
       manual_state_lock=excluded.manual_state_lock, updated_at=excluded.updated_at`,
    [
      task.id, task.title, task.description, task.status, task.provider,
      task.activeSessionId, task.manualStateLock, task.createdAt, task.updatedAt,
    ]
  )
}

export function replaceSessions(db: SqlJsDB, taskId: string, sessions: Session[]): void {
  db.run('DELETE FROM sessions WHERE task_id = ?', [taskId])
  for (const s of sessions) {
    db.run(
      'INSERT INTO sessions (id, task_id, provider, provider_session_id, state, workspace_path, started_at, finished_at, exit_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [s.id, s.taskId, s.provider, s.providerSessionId, s.state, s.workspacePath, s.startedAt, s.finishedAt, s.exitCode]
    )
  }
}

export function replaceInboxItems(db: SqlJsDB, taskId: string, items: InboxItem[]): void {
  db.run('DELETE FROM inbox_items WHERE task_id = ?', [taskId])
  for (const item of items) {
    db.run(
      'INSERT INTO inbox_items (id, task_id, session_id, kind, payload, state, created_at, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [item.id, item.taskId, item.sessionId, item.kind, json(item.payload), item.state, item.createdAt, item.answeredAt]
    )
  }
}

export function getTaskIdForSession(db: SqlJsDB, sessionId: string): string | null {
  const row = queryOne(db, 'SELECT task_id FROM sessions WHERE id = ? LIMIT 1', [sessionId])
  return row ? (row[0] as string) : null
}
