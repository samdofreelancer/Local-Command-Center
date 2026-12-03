/**
 * SQLite database access for the Local Task Command Center daemon.
 *
 * Uses sql.js (pure JavaScript + WebAssembly) so there is no native
 * compilation step. sql.js initialises asynchronously (`initSqlJs`), after
 * which its `Database` class is synchronous. The database file lives in the
 * app's local data directory and is rewritten on checkpoint / shutdown.
 */

import initSqlJs from 'sql.js'
import type { DatabaseInstance } from 'sql.js'
import fs from 'node:fs'
import path from 'node:path'

export type SqlJsDB = DatabaseInstance

const SCHEMA_VERSION = 1

const V1_SCHEMA = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT NOT NULL,
  active_session_id TEXT,
  manual_state_lock TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_session_id TEXT,
  state TEXT NOT NULL,
  workspace_path TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  exit_code INTEGER
);

CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  session_id TEXT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  answered_at TEXT
);

CREATE TABLE IF NOT EXISTS task_events (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  session_id TEXT,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  payload TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  provider_event_id TEXT UNIQUE
);
`

/** Open (or create) the local SQLite database and run migrations. */
export async function openDb(dbPath: string): Promise<SqlJsDB> {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const SQL = await initSqlJs()
  let db: SqlJsDB
  if (fs.existsSync(dbPath)) {
    db = new SQL.Database(fs.readFileSync(dbPath))
  } else {
    db = new SQL.Database()
  }
  db.exec('PRAGMA journal_mode = WAL')
  migrate(db)
  return db
}

/** Persist the in-memory database to disk. Call on shutdown/checkpoint. */
export function persistDb(db: SqlJsDB, dbPath: string): void {
  fs.writeFileSync(dbPath, Buffer.from(db.export()))
}

export function closeDb(db: SqlJsDB): void {
  db.close()
}

function migrate(db: SqlJsDB): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
  const row = db
    .prepare('SELECT MAX(version) AS v FROM schema_migrations')
    .get() as { v: number } | null
  const version = row?.v ?? 0
  if (version >= SCHEMA_VERSION) {
    return
  }
  db.run('BEGIN')
  db.exec(V1_SCHEMA)
  db.run('INSERT INTO schema_migrations (version) VALUES (?)', [SCHEMA_VERSION])
  db.run('COMMIT')
}
