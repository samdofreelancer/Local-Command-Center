import { describe, expect, it } from 'vitest'
import { applyTaskEvent, makeEvent, type TaskProjection } from '../src/index.js'

function emptyState(): TaskProjection {
  return { task: null, sessions: [], inboxItems: [] }
}

function openTaskState(taskId = 't1'): TaskProjection {
  const state = emptyState()
  const created = makeEvent({
    taskId,
    type: 'task.created',
    actor: 'user',
    payload: { title: 'Task', provider: 'opencode' },
  })
  return applyTaskEvent(state, created)
}

function startedEvent(taskId: string, sessionId = 's1') {
  return makeEvent({
    taskId,
    sessionId,
    type: 'session.started',
    actor: 'adapter',
    payload: {
      sessionId,
      provider: 'opencode',
      workspacePath: '/tmp/workspace',
    },
  })
}

function completedEvent(taskId: string, sessionId = 's1') {
  return makeEvent({
    taskId,
    sessionId,
    type: 'session.completed',
    actor: 'adapter',
    payload: { sessionId },
  })
}

describe('applyTaskEvent', () => {
  it('moves a new task from OPEN to IN_PROGRESS when its session starts', () => {
    const state = openTaskState()
    const next = applyTaskEvent(state, startedEvent('t1'))
    expect(next.task?.status).toBe('IN_PROGRESS')
    expect(next.task?.activeSessionId).toBe('s1')
  })

  it('keeps an in-progress task in place when input is requested', () => {
    const state = applyTaskEvent(openTaskState(), startedEvent('t1'))
    const requested = applyTaskEvent(
      state,
      makeEvent({
        taskId: 't1',
        sessionId: 's1',
        type: 'session.input_requested',
        actor: 'adapter',
        payload: {
          sessionId: 's1',
          inboxItemId: 'i1',
          kind: 'permission',
          payload: { prompt: 'Allow?' },
        },
      })
    )
    expect(requested.task?.status).toBe('IN_PROGRESS')
    expect(requested.inboxItems).toHaveLength(1)
    expect(requested.inboxItems[0]?.state).toBe('open')
  })

  it('transitions a completed session to REVIEW', () => {
    const state = applyTaskEvent(openTaskState(), startedEvent('t1'))
    const next = applyTaskEvent(state, completedEvent('t1'))
    expect(next.task?.status).toBe('REVIEW')
    expect(next.sessions[0]?.state).toBe('completed')
  })

  it('allows a manual move to DONE', () => {
    const state = applyTaskEvent(openTaskState(), startedEvent('t1'))
    const next = applyTaskEvent(
      state,
      makeEvent({
        taskId: 't1',
        type: 'task.moved',
        actor: 'user',
        payload: { status: 'DONE' },
      })
    )
    expect(next.task?.status).toBe('DONE')
  })

  it('starts a follow-up from Review and puts its task back in IN_PROGRESS', () => {
    const state = applyTaskEvent(openTaskState(), startedEvent('t1'))
    const reviewed = applyTaskEvent(state, completedEvent('t1'))
    expect(reviewed.task?.status).toBe('REVIEW')
    const followedUp = applyTaskEvent(reviewed, startedEvent('t1', 's2'))
    expect(followedUp.task?.status).toBe('IN_PROGRESS')
    expect(followedUp.task?.activeSessionId).toBe('s2')
    expect(followedUp.task?.manualStateLock).toBeNull()
  })

  it('creates an inbox item for an input request (dedup by provider event ID is handled at the service layer)', () => {
    const state = applyTaskEvent(openTaskState(), startedEvent('t1'))
    const req = makeEvent({
      taskId: 't1',
      sessionId: 's1',
      type: 'session.input_requested',
      actor: 'adapter',
      payload: {
        sessionId: 's1',
        inboxItemId: 'i1',
        kind: 'decision',
        payload: { choice: 'yes|no' },
      },
    })
    const once = applyTaskEvent(state, req)
    expect(once.inboxItems.filter((i) => i.id === 'i1')).toHaveLength(1)
    expect(once.task?.status).toBe('IN_PROGRESS')
  })

  it('throws when creating a task that already exists', () => {
    const state = openTaskState()
    const created = makeEvent({
      taskId: 't1',
      type: 'task.created',
      actor: 'user',
      payload: { title: 'Task', provider: 'opencode' },
    })
    expect(() => applyTaskEvent(state, created)).toThrow()
  })
})

