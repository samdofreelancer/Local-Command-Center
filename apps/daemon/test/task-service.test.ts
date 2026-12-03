import { describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { TaskService } from '../src/task-service.js'
import { type ProviderObservation } from '@command-center/adapters'

function decisionRequest(sessionId: string): ProviderObservation {
  return {
    kind: 'session.input_requested',
    sessionId,
    providerEventId: 'evt-decision-1',
    providerSessionId: null,
    requestKind: 'decision',
    payload: { choice: 'yes|no' },
  }
}

async function newService() {
  const db = await openDb(':memory:')
  return { service: new TaskService({ db }) }
}

describe('TaskService', () => {
  it('records one inbox item and leaves a task IN_PROGRESS for a decision request', async () => {
    const { service } = await newService()
    const taskId = service.createTask({ title: 'Choose adapter protocol', provider: 'opencode' })
    const sessionId = service.startSession(taskId, {
      provider: 'opencode',
      workspacePath: '/tmp/workspace',
    })
    service.recordProviderObservation(sessionId, decisionRequest(sessionId))
    expect(service.getTask(taskId)?.status).toBe('IN_PROGRESS')
    expect(service.listInbox(taskId)).toHaveLength(1)
  })

  it('does not duplicate an inbox item when the same provider event is replayed', async () => {
    const { service } = await newService()
    const taskId = service.createTask({ title: 'T', provider: 'opencode' })
    const sessionId = service.startSession(taskId, {
      provider: 'opencode',
      workspacePath: '/tmp/workspace',
    })
    const req = decisionRequest(sessionId)
    service.recordProviderObservation(sessionId, req)
    service.recordProviderObservation(sessionId, req)
    expect(service.listInbox(taskId)).toHaveLength(1)
  })

  it('transitions a completed session to REVIEW', async () => {
    const { service } = await newService()
    const taskId = service.createTask({ title: 'T', provider: 'opencode' })
    const sessionId = service.startSession(taskId, {
      provider: 'opencode',
      workspacePath: '/tmp/workspace',
    })
    service.recordProviderObservation(sessionId, {
      kind: 'session.completed',
      sessionId,
      providerEventId: 'evt-complete-1',
      providerSessionId: null,
      payload: {},
    })
    expect(service.getTask(taskId)?.status).toBe('REVIEW')
  })

  it('keeps an unanswered inbox item and leaves the task IN_PROGRESS', async () => {
    const { service } = await newService()
    const taskId = service.createTask({ title: 'T', provider: 'opencode' })
    const sessionId = service.startSession(taskId, {
      provider: 'opencode',
      workspacePath: '/tmp/workspace',
    })
    service.recordProviderObservation(sessionId, decisionRequest(sessionId))
    expect(service.getTask(taskId)?.status).toBe('IN_PROGRESS')
    expect(service.listInbox(taskId)).toHaveLength(1)
  })

  it('allows a manual move to DONE without dismissing an open inbox item', async () => {
    const { service } = await newService()
    const taskId = service.createTask({ title: 'T', provider: 'opencode' })
    const sessionId = service.startSession(taskId, {
      provider: 'opencode',
      workspacePath: '/tmp/workspace',
    })
    service.recordProviderObservation(sessionId, decisionRequest(sessionId))
    service.moveTask(taskId, { status: 'DONE' })
    expect(service.getTask(taskId)?.status).toBe('DONE')
    expect(service.listInbox(taskId)[0]?.state).toBe('open')
  })
})
