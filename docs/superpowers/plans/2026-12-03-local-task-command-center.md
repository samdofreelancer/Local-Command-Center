# Local Task Command Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local-only Kanban application that manages app-launched OpenCode sessions, moves tasks through Open → In progress → Review → Done, and surfaces required decisions in an Inbox.

**Architecture:** A React/Vite browser UI communicates only with a loopback Node daemon. The daemon owns SQLite projections and immutable task events, publishes SSE after committed mutations, and invokes provider-neutral CLI adapters. The first OpenCode adapter starts as a controllable subprocess boundary with a fixture-driven event parser; real CLI protocol confirmation is an explicit adapter spike.

**Tech Stack:** pnpm workspace; React + TypeScript + Vite; Node.js + TypeScript + Fastify; Zod; SQLite (`better-sqlite3`); Vitest; Playwright component-free browser smoke test only if Vite setup supports it.

**Spec:** `docs/superpowers/specs/2026-12-03-local-task-command-center-design.md`

## Global Constraints

- Bind the daemon to loopback only; no telemetry, cloud sync, remote execution, or credential persistence.
- The MVP manages sessions launched/resumed by the app only; it does not discover external OpenCode sessions.
- UI never invokes a CLI or reads SQLite directly.
- Permission/decision/question events create an Inbox item while the task remains `IN_PROGRESS`.
- Every mutation appends a `TaskEvent` in the same SQLite transaction as its projection update.
- Manual Kanban moves remain user-visible events and cannot auto-approve a CLI request.

## Review Focus

- Duplicate provider events must not create duplicate inbox items or repeat a transition; cover this in Task 3.
- A completed follow-up started from Review must return to Review, not Done; cover this in Task 4.
- An unanswered Inbox item must leave the task In progress across daemon restart; cover this in Task 3.
- The loopback API must reject a non-loopback bind configuration; cover this in Task 5.
- Realtime clients must receive only post-commit snapshots/events; cover this in Task 5.

---

## File Structure

- `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json` — workspace scripts and strict TypeScript defaults.
- `packages/domain/src/*` — provider-neutral types, state reducer, event factory and tests.
- `packages/adapters/src/*` — adapter contract and OpenCode fixture parser.
- `apps/daemon/src/*` — SQLite repository, task service, Fastify routes, SSE hub and daemon entrypoint.
- `apps/web/src/*` — API client, state subscription, Kanban board, Inbox, task detail and app shell.
- `apps/*/test/*`, `packages/*/test/*` — Vitest coverage grouped by responsibility.

### Task 1: Workspace and domain contracts

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.workspace.ts`
- Create: `packages/domain/package.json`, `packages/domain/src/types.ts`, `packages/domain/src/task-reducer.ts`, `packages/domain/src/index.ts`
- Test: `packages/domain/test/task-reducer.test.ts`

**Interfaces:**
- Produces: `TaskStatus`, `TaskEvent`, `TaskProjection`, `InboxItem`, `applyTaskEvent(state, event): TaskProjection`.
- Produces: `makeEvent(input): TaskEvent` with UUID, actor, type, payload and occurrence time.

- [ ] **Step 1: Write failing reducer tests**

```ts
it('moves a new task from OPEN to IN_PROGRESS when its session starts', () => {
  expect(applyTaskEvent(task, startedEvent).status).toBe('IN_PROGRESS');
});

it('keeps an in-progress task in place when input is requested', () => {
  expect(applyTaskEvent(task, inputRequestedEvent).status).toBe('IN_PROGRESS');
});
```

- [ ] **Step 2: Run domain tests and verify they fail because the exports do not exist**

Run: `pnpm --filter @command-center/domain test`

- [ ] **Step 3: Implement strict domain types and the minimal pure reducer**

Use discriminated event payloads for `task.created`, `session.started`, `session.input_requested`, `session.completed`, `task.moved`, and `inbox.answered`; reject unsupported state changes with a typed result.

- [ ] **Step 4: Add reducer tests for completed session → REVIEW, user move → DONE, and Review follow-up → IN_PROGRESS**

- [ ] **Step 5: Run the package tests and workspace typecheck**

Run: `pnpm --filter @command-center/domain test && pnpm typecheck`

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json vitest.workspace.ts packages/domain
git commit -m "feat: add task domain event reducer"
```

### Task 2: Adapter contract and OpenCode fixture parser

**Files:**
- Create: `packages/adapters/package.json`, `packages/adapters/src/adapter.ts`, `packages/adapters/src/opencode-parser.ts`, `packages/adapters/src/index.ts`
- Test: `packages/adapters/test/opencode-parser.test.ts`

**Interfaces:**
- Consumes: `TaskEvent` and Inbox payload types from `@command-center/domain`.
- Produces: `ProviderAdapter`, `ProviderObservation`, `parseOpenCodeLine(line): ProviderObservation | null`.

- [ ] **Step 1: Write failing parser tests for a session-start line, a decision request, a completion, and an unknown line**

```ts
expect(parseOpenCodeLine('{"type":"permission.requested","id":"p1"}')).toMatchObject({
  kind: 'input_requested',
  requestKind: 'permission',
});
expect(parseOpenCodeLine('unstructured output')).toBeNull();
```

- [ ] **Step 2: Run the adapter tests and verify the parser is missing**

Run: `pnpm --filter @command-center/adapters test`

- [ ] **Step 3: Implement the provider-neutral adapter interface and conservative JSONL fixture parser**

The parser must be explicitly isolated from the future subprocess runner; unknown input stays non-actionable.

- [ ] **Step 4: Add a parser test that malformed JSON returns `null` without throwing**

- [ ] **Step 5: Run adapter tests and workspace typecheck**

Run: `pnpm --filter @command-center/adapters test && pnpm typecheck`

- [ ] **Step 6: Commit**

```bash
git add packages/adapters
git commit -m "feat: add provider adapter contract"
```

### Task 3: SQLite event repository and task service

**Files:**
- Create: `apps/daemon/package.json`, `apps/daemon/src/db.ts`, `apps/daemon/src/task-repository.ts`, `apps/daemon/src/task-service.ts`
- Test: `apps/daemon/test/task-service.test.ts`

**Interfaces:**
- Consumes: `applyTaskEvent`, `TaskEvent`, `ProviderObservation`.
- Produces: `TaskService.createTask(input)`, `startSession(taskId, input)`, `recordProviderObservation(sessionId, observation)`, `moveTask(taskId, status)`, `answerInbox(itemId, response)`, `listBoard()`.

- [ ] **Step 1: Write failing service tests against a temporary SQLite database**

```ts
it('records one inbox item and leaves a task IN_PROGRESS for a decision request', () => {
  service.recordProviderObservation(sessionId, decisionRequest);
  expect(service.getTask(taskId)?.status).toBe('IN_PROGRESS');
  expect(service.listInbox()).toHaveLength(1);
});

it('does not duplicate an inbox item when the same provider event is replayed', () => {
  service.recordProviderObservation(sessionId, decisionRequest);
  service.recordProviderObservation(sessionId, decisionRequest);
  expect(service.listInbox()).toHaveLength(1);
});
```

- [ ] **Step 2: Run daemon service tests and verify they fail because the service is missing**

Run: `pnpm --filter @command-center/daemon test -- task-service`

- [ ] **Step 3: Implement migrations, transactional event append/projection updates, and deduplication by provider event ID**

Create tables for tasks, sessions, inbox items and task events. Enable SQLite WAL and run all mutation/projection operations in one transaction.

- [ ] **Step 4: Add restart/reload test for an unanswered Inbox item and test a completed session transitions to REVIEW**

- [ ] **Step 5: Run daemon tests and workspace typecheck**

Run: `pnpm --filter @command-center/daemon test && pnpm typecheck`

- [ ] **Step 6: Commit**

```bash
git add apps/daemon
git commit -m "feat: persist task events and inbox"
```

### Task 4: Session coordinator and safe manual workflow

**Files:**
- Create: `apps/daemon/src/session-coordinator.ts`, `apps/daemon/src/manual-lock.ts`
- Modify: `apps/daemon/src/task-service.ts`
- Test: `apps/daemon/test/session-coordinator.test.ts`

**Interfaces:**
- Consumes: `ProviderAdapter`, `TaskService`.
- Produces: `SessionCoordinator.start(taskId, request)`, `resumeFromInbox(itemId, response)`, `reconcileActiveSessions()`.

- [ ] **Step 1: Write failing coordinator tests with an in-memory fake adapter**

```ts
it('starts a follow-up from REVIEW and puts its task back in IN_PROGRESS', async () => {
  await coordinator.start(reviewTask.id, followUp);
  expect(service.getTask(reviewTask.id)?.status).toBe('IN_PROGRESS');
});

it('records a manual move without approving an open Inbox item', async () => {
  service.moveTask(taskId, 'DONE');
  expect(service.getInbox(itemId)?.state).toBe('open');
});
```

- [ ] **Step 2: Run the coordinator tests and verify they fail because coordinator behavior is absent**

Run: `pnpm --filter @command-center/daemon test -- session-coordinator`

- [ ] **Step 3: Implement coordinator commands and persisted manual-lock metadata**

The coordinator is the only layer allowed to call provider adapters. It maps observations into service calls and clears the matching lock after a follow-up completion.

- [ ] **Step 4: Add test that `reconcileActiveSessions` turns an unrecoverable session into a visible Inbox error without changing task status**

- [ ] **Step 5: Run daemon test suite**

Run: `pnpm --filter @command-center/daemon test`

- [ ] **Step 6: Commit**

```bash
git add apps/daemon/src apps/daemon/test
git commit -m "feat: coordinate local provider sessions"
```

### Task 5: Loopback API and realtime events

**Files:**
- Create: `apps/daemon/src/http-server.ts`, `apps/daemon/src/sse-hub.ts`, `apps/daemon/src/main.ts`
- Test: `apps/daemon/test/http-server.test.ts`

**Interfaces:**
- Consumes: `TaskService`, `SessionCoordinator`.
- Produces: loopback REST endpoints and `GET /api/events` SSE stream as declared in the system design.

- [ ] **Step 1: Write failing Fastify injection tests for task creation, manual move, Inbox response, and SSE notification**

```ts
it('publishes a task.changed event only after a successful status mutation', async () => {
  await app.inject({ method: 'PATCH', url: `/api/tasks/${taskId}/status`, payload: { status: 'DONE' } });
  expect(hub.events()).toContainEqual(expect.objectContaining({ type: 'task.changed' }));
});
```

- [ ] **Step 2: Run HTTP tests and verify they fail because server routes do not exist**

Run: `pnpm --filter @command-center/daemon test -- http-server`

- [ ] **Step 3: Implement Zod-validated REST routes, a post-commit publish hook, and loopback-only startup validation**

Reject any host other than `127.0.0.1`, `::1`, or `localhost`; no CORS wildcard.

- [ ] **Step 4: Add test that a non-loopback host setting is rejected before the server listens**

- [ ] **Step 5: Run daemon tests and typecheck**

Run: `pnpm --filter @command-center/daemon test && pnpm typecheck`

- [ ] **Step 6: Commit**

```bash
git add apps/daemon
git commit -m "feat: expose local task control API"
```

### Task 6: Kanban board and Inbox UI

**Files:**
- Create: `apps/web/package.json`, `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/app.tsx`, `apps/web/src/api.ts`
- Create: `apps/web/src/components/kanban-board.tsx`, `apps/web/src/components/task-card.tsx`, `apps/web/src/components/inbox-panel.tsx`, `apps/web/src/styles.css`
- Test: `apps/web/src/components/kanban-board.test.tsx`, `apps/web/src/components/inbox-panel.test.tsx`

**Interfaces:**
- Consumes: daemon REST API and `task.changed` SSE events.
- Produces: board columns that map exactly to `OPEN`, `IN_PROGRESS`, `REVIEW`, `DONE`; Inbox answer controls.

- [ ] **Step 1: Write failing UI tests for status grouping and an Inbox decision that keeps the task in In progress**

```tsx
expect(screen.getByRole('heading', { name: 'IN PROGRESS' })).toContainElement(
  screen.getByText('Choose adapter protocol'),
);
expect(screen.getByText('Choose adapter protocol')).toBeInTheDocument();
```

- [ ] **Step 2: Run web tests and verify they fail because components do not exist**

Run: `pnpm --filter @command-center/web test -- kanban-board`

- [ ] **Step 3: Implement the UI shell, board, Inbox, optimistic-safe manual move action, and SSE refresh handling**

Use the approved mockup's dark information hierarchy. The UI must display a pending permission/decision distinctly while retaining its task under In progress.

- [ ] **Step 4: Add test that a Review follow-up action calls the session-start endpoint and moves the rendered task to In progress after the response**

- [ ] **Step 5: Run web test suite, typecheck, and production build**

Run: `pnpm --filter @command-center/web test && pnpm typecheck && pnpm --filter @command-center/web build`

- [ ] **Step 6: Commit**

```bash
git add apps/web
git commit -m "feat: add Kanban board and inbox"
```

### Task 7: End-to-end local workflow and operator documentation

**Files:**
- Create: `apps/daemon/test/workflow.integration.test.ts`, `README.md`, `.gitignore`
- Modify: root `package.json`

**Interfaces:**
- Consumes: daemon HTTP server and fixture adapter.
- Produces: `pnpm dev` to run both apps and documented local data location/limitations.

- [ ] **Step 1: Write a failing integration test for Open → In progress → Inbox response → Review → follow-up → Done**

```ts
it('keeps a decision-blocked task in progress and reaches review after the response', async () => {
  // create task, start session, emit request, answer inbox, emit completion
  expect(service.getTask(taskId)?.status).toBe('REVIEW');
});
```

- [ ] **Step 2: Run the integration test and verify it fails before the complete fixture workflow exists**

Run: `pnpm --filter @command-center/daemon test -- workflow.integration`

- [ ] **Step 3: Add the fixture adapter harness and minimal scripts/documentation**

Document run commands, data location, loopback-only behavior, known OpenCode adapter limitation, and that only app-managed sessions are supported.

- [ ] **Step 4: Run the full workspace test suite, typecheck, and production build**

Run: `pnpm test && pnpm typecheck && pnpm build`

- [ ] **Step 5: Commit**

```bash
git add README.md .gitignore package.json apps packages
git commit -m "docs: document local command center workflow"
```

## Self-review

- Spec coverage: Tasks 1–5 implement domain lifecycle, persistence, adapters, Inbox, loopback API and realtime events; Task 6 implements the approved UI; Task 7 verifies the end-to-end workflow and documents local constraints.
- Type consistency: adapter observations are provider facts; `TaskService` maps them to `TaskEvent`; UI only speaks HTTP/SSE.
- Review Focus: duplicate events (Task 3), follow-up lifecycle (Task 4/6), restart persistence (Task 3), loopback enforcement and post-commit realtime (Task 5) each have a named test.
- Proportion: the plan fixes interfaces and verification boundaries without prescribing function bodies.
