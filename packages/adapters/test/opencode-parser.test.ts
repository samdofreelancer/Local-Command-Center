import { describe, expect, it } from 'vitest'
import { parseOpenCodeLine } from '../src/index.js'

describe('parseOpenCodeLine', () => {
  it('parses a session-start line into a session.started observation', () => {
    const obs = parseOpenCodeLine(
      '{"type":"session.started","id":"s1","workspacePath":"/tmp/ws"}'
    )
    expect(obs).toMatchObject({
      kind: 'session.started',
      sessionId: 's1',
    })
  })

  it('parses a permission request into an input_requested observation', () => {
    const obs = parseOpenCodeLine('{"type":"permission.requested","id":"p1"}')
    expect(obs).toMatchObject({
      kind: 'session.input_requested',
      requestKind: 'permission',
    })
  })

  it('parses a decision request into an input_requested observation', () => {
    const obs = parseOpenCodeLine('{"type":"decision.requested","id":"d1"}')
    expect(obs).toMatchObject({
      kind: 'session.input_requested',
      requestKind: 'decision',
    })
  })

  it('parses a completion line into a session.completed observation', () => {
    const obs = parseOpenCodeLine('{"type":"session.completed","id":"s1","exit_code":0}')
    expect(obs).toMatchObject({
      kind: 'session.completed',
      sessionId: 's1',
    })
  })

  it('returns null for unstructured output', () => {
    expect(parseOpenCodeLine('unstructured output')).toBeNull()
    expect(parseOpenCodeLine('')).toBeNull()
    expect(parseOpenCodeLine('   ')).toBeNull()
  })

  it('returns null for malformed JSON without throwing', () => {
    expect(() => parseOpenCodeLine('{not json')).not.toThrow()
    expect(parseOpenCodeLine('{not json')).toBeNull()
    expect(() => parseOpenCodeLine('{"type":"session.started"')).not.toThrow()
    expect(parseOpenCodeLine('{"type":"session.started"')).toBeNull()
  })

  it('returns null for JSON without a recognised type', () => {
    expect(parseOpenCodeLine('{"type":"telemetry.ping","id":"x"}')).toBeNull()
    expect(parseOpenCodeLine('{"id":"no-type"}')).toBeNull()
  })
})
