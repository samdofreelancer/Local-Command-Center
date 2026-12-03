/**
 * Conservative OpenCode JSONL event parser (fixture / spike quality).
 *
 * This parser is deliberately isolated from the subprocess runner: it receives
 * a single line of text and returns a provider-neutral observation, or null
 * when the line is not actionable. Unknown input never throws.
 *
 * OpenCode emits machine-readable JSONL on its control surface. Each line is a
 * JSON object with a `type` field. This parser recognises the subset needed
 * for the MVP and treats everything else as non-actionable.
 */

import { type InboxKind } from '@command-center/domain'
import { type ProviderObservation } from './adapter.js'

type OpenCodeLine = {
  type?: string
  id?: string
  session_id?: string
  sessionId?: string
  exit_code?: number
  [key: string]: unknown
}

/** OpenCode request types mapped to inbox kinds. */
const INPUT_REQUEST_TYPES: Record<string, InboxKind> = {
  'permission.requested': 'permission',
  'decision.requested': 'decision',
  'question.requested': 'question',
}

/**
 * Parse a single OpenCode output line into a ProviderObservation.
 *
 * Returns null for empty lines, non-JSON text, malformed JSON, and any JSON
 * without a recognised `type`. Throws on no input.
 */
export function parseOpenCodeLine(line: string): ProviderObservation | null {
  const trimmed = line.trim()
  if (!trimmed) {
    return null
  }

  let parsed: OpenCodeLine
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    // Malformed JSON is non-actionable, never fatal.
    return null
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }

  const type: string | undefined = parsed.type
  if (!type) {
    return null
  }

  const sessionId: string | null =
    (parsed.sessionId ?? parsed.session_id ?? parsed.id ?? null) as string | null

  if (type === 'session.started') {
    return {
      kind: 'session.started',
      sessionId: sessionId ?? '',
      providerSessionId: null,
      payload: parsed,
    }
  }

  if (type === 'session.completed') {
    return {
      kind: 'session.completed',
      sessionId: sessionId ?? '',
      providerSessionId: null,
      payload: parsed,
    }
  }

  const requestKind = INPUT_REQUEST_TYPES[type]
  if (requestKind) {
    return {
      kind: 'session.input_requested',
      sessionId: sessionId ?? '',
      providerSessionId: null,
      payload: parsed,
      requestKind,
    }
  }

  return null
}
