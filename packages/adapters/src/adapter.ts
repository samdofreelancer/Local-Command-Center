/**
 * Provider-neutral adapter contract.
 *
 * The daemon's SessionCoordinator is the only layer allowed to call provider
 * adapters. Adapters translate a provider CLI (OpenCode, Codex, Claude, …) into
 * domain facts — they never decide Kanban state themselves.
 *
 * The OpenCode implementation begins as a controllable subprocess boundary
 * behind this interface; real CLI protocol confirmation is an explicit spike.
 */

import { type InboxKind } from '@command-center/domain'

export type ObservationKind =
  | 'session.started'
  | 'session.input_requested'
  | 'session.completed'
  | 'session.error'

export interface ProviderObservation {
  kind: ObservationKind
  sessionId: string
  providerSessionId: string | null
  payload: unknown
  /** populated when kind === 'session.input_requested' */
  requestKind?: InboxKind
}

export interface ProviderCapabilities {
  supportsInputRequests: boolean
  inputRequestKinds: InboxKind[]
}

export interface ProviderSession {
  id: string
  providerSessionId: string | null
  state: 'starting' | 'running' | 'completed' | 'failed' | 'unknown'
  workspacePath: string
}

export interface StartSessionInput {
  workspacePath: string
  title?: string
}

export interface ResumeSessionInput {
  providerSessionId: string
  workspacePath: string
}

/**
 * Standard interface every provider adapter must implement.
 */
export interface ProviderAdapter {
  readonly provider: string
  capabilities(): Promise<ProviderCapabilities>
  startSession(input: StartSessionInput): Promise<ProviderSession>
  resumeSession(input: ResumeSessionInput): Promise<ProviderSession>
  stopSession(sessionId: string): Promise<void>
  observe(sessionId: string): AsyncIterable<ProviderObservation>
  answerRequest(sessionId: string, response: unknown): Promise<void>
}
