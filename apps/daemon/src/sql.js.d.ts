/**
 * Ambient declarations for sql.js (pure-JS/WebAssembly SQLite).
 *
 * sql.js exports an async `initSqlJs` factory; calling it resolves to an object
 * exposing the synchronous `Database` class used for all queries.
 */

declare module 'sql.js' {
  interface DatabaseInstance {
    exec(sql: string): void
    run(sql: string, params?: unknown[]): { lastInsertRowid: number; changes: number }
    prepare(sql: string): StatementInstance
    close(): void
    export(): Uint8Array
  }

  interface StatementInstance {
    bind(params: unknown[]): StatementInstance
    step(): boolean
    get(): unknown
    getAll(): unknown[]
    run(params?: unknown[]): unknown
    free(): void
    columns(): string[]
  }

  function initSqlJs(options?: { locateFile?: (file: string) => string }): Promise<{
    Database: new (
      buffer?: Uint8Array | string | ArrayBuffer | null
    ) => DatabaseInstance
  }>

  export default initSqlJs
  export { initSqlJs }
  export type { DatabaseInstance, StatementInstance }
}
