# Local Task Command Center — System Design

## Intent

Một webapp chỉ chạy cục bộ để quản lý task thay vì phải dò từng session CLI. Nó đưa task lên Kanban board, tự cập nhật theo session, giữ task tại **In progress** khi cần permission/decision, và để người dùng kéo-thả ghi đè trạng thái.

## Goals

- Chạy hoàn toàn trên máy người dùng; dữ liệu và transcript không rời máy.
- Quản lý lifecycle `OPEN → IN_PROGRESS → REVIEW → DONE`.
- OpenCode là adapter đầu tiên; thêm Codex/Claude mà không thay đổi domain model/UI.
- Có Inbox thống nhất cho permission, question và decision.
- Hiển thị cập nhật realtime và lưu lịch sử có thể giải thích được.

## Non-goals (MVP)

- Không thay thế terminal/chat UI gốc của CLI.
- Không đồng bộ cloud, collaboration đa người dùng, hoặc remote execution.
- Không tự bấm approve permission thay người dùng.

## Approaches considered

1. Frontend đọc log CLI trực tiếp: nhanh nhưng phụ thuộc format log và không điều khiển session tốt.
2. Desktop shell Tauri/Electron: đóng gói đẹp nhưng tăng độ phức tạp phát hành sớm.
3. **Chọn: local webapp + local daemon.** UI và daemon chạy trên `localhost`; daemon sở hữu SQLite và adapter subprocess. Đây là điểm cân bằng tốt nhất giữa MVP nhanh, khả năng quan sát, và mở rộng nhiều CLI.

## Components

### Browser UI (React + TypeScript)

- Kanban board, task detail drawer, session timeline và Inbox.
- Gọi REST cho mutation; nhận SSE/WebSocket cho update realtime.
- Không gọi CLI hoặc đọc file/SQLite trực tiếp.

### Local daemon (Node.js + TypeScript)

- Local HTTP API, event broadcaster, task service và session coordinator.
- Khởi động/tiếp tục/dừng session qua adapter; daemon chạy child process và lưu process metadata.
- Duy nhất daemon được đọc/ghi SQLite và tương tác filesystem workspace.

### Adapter host

- Interface chuẩn hoá nhiều CLI:
  - `capabilities()`
  - `startSession(input)` / `resumeSession(input)` / `stopSession(sessionId)`
  - `observe(sessionId)` hoặc stream event
  - `answerRequest(sessionId, response)`
- Adapter OpenCode chuyển CLI output, exit code, structured events và request permission/decision thành domain events.
- Adapter không tự quyết định Kanban state; chỉ báo sự thật của provider.

### SQLite event store

- Lưu projection hiện tại (`tasks`, `sessions`, `inbox_items`) và immutable event log (`task_events`).
- WAL mode; migration versioned; database đặt trong app data directory local.
- Transcript lớn chỉ lưu reference/path cục bộ, không bắt buộc copy vào database ở MVP.

## Domain model

`Task`: `id`, `title`, `description`, `status`, `provider`, `activeSessionId`, `manualStateLock?`, timestamps.

`Session`: `id`, `taskId`, `provider`, `providerSessionId`, `state`, `workspacePath`, `startedAt`, `finishedAt`, `exitCode?`.

`InboxItem`: `id`, `taskId`, `sessionId`, `kind` (`permission|decision|question|error`), `payload`, `state` (`open|answered|dismissed`), timestamps.

`TaskEvent`: `id`, `taskId`, `sessionId?`, `type`, `actor` (`user|system|adapter`), `payload`, `occurredAt`.

## State and transition rules

| Event | Result |
| --- | --- |
| User creates task | `OPEN` |
| `session.started` | `IN_PROGRESS` |
| `session.requested_input` | Stay `IN_PROGRESS`; create Inbox item |
| User answers Inbox item | Adapter resumes session; remain `IN_PROGRESS` |
| `session.completed` | `REVIEW` |
| User starts a follow-up from Review | `IN_PROGRESS`, creates/resumes session |
| User manually drops to Done | `DONE` |
| Manual move to another non-terminal column | Change `status`; record override event |

Auto transitions are ignored only while an explicit manual lock is active for the matching session; otherwise an authoritative provider event wins. Completing a follow-up session always clears that lock and moves the task to Review.

## API shape (MVP)

- `GET /api/tasks` / `POST /api/tasks`
- `PATCH /api/tasks/:id/status` — manual move
- `POST /api/tasks/:id/sessions` — start or follow-up session
- `POST /api/inbox/:id/respond` — decision/permission answer
- `GET /api/tasks/:id/events`
- `GET /api/events` — server-sent events; local loopback only

Mutations append a domain event in the same SQLite transaction as projections, then publish one SSE notification after commit.

## Reliability and recovery

- On daemon startup, load non-terminal sessions and ask their adapter to reconcile with any live CLI process/session reference.
- If provider state cannot be recovered, mark the session `unknown`, create a visible Inbox error, and leave the task in `IN_PROGRESS` rather than silently moving it.
- Every adapter event includes provider/session correlation IDs; duplicate events are de-duplicated before projection.
- SQLite is the source of truth. UI state is disposable and rebuilt from API.

## Security and privacy

- Bind server to loopback only; no network sync or telemetry in MVP.
- No tokens stored by the app unless a later provider adapter explicitly requires one.
- Permission and decision text remains local and is shown to the user before a response is sent to the CLI.

## Implementation calls

- Vite + React frontend, Node.js/TypeScript daemon, SQLite via a synchronous transactional driver, and SSE for one-way live updates.
- A monorepo with `apps/web`, `apps/daemon`, `packages/domain`, and `packages/adapters` keeps adapter contracts independent from UI.
- OpenCode integration begins with a resilient process/event parser behind an adapter, not CLI-specific logic embedded in UI or task service.

## Open questions deferred from MVP

- Exact OpenCode machine-readable event surface (JSONL/API/terminal parsing) must be confirmed during adapter spike.
- Whether manual state locks should survive daemon restart is a product choice; default is to persist them for safety.

## MVP scope decision

MVP manages only sessions that it launches or resumes through its own adapter. It does **not** discover or adopt OpenCode sessions created outside the app. This keeps task/session ownership and recovery deterministic; external-session adoption is a future adapter capability.
