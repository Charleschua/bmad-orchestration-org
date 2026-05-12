import type { CanonicalEvent } from '@/lib/db/event-log/types';

/**
 * Resolves scalar confidence used for deterministic intent precedence (FR7/architecture §6).
 *
 * Default implementation is the Story 3.2 feature engine (PRD §6): pure, deterministic rules on
 * immutable Slack payload text + metadata; non-Slack evaluable types return BASE only.
 */
export type ConfidenceResolver = (event: CanonicalEvent) => number;

/** PRD §6 BASE — inclusive floor for participation in intent reduction (Story 3.1). */
export const CONFIDENCE_BASE = 0.5;

/** IMPERATIVE (+0.2): whole-token keywords after {@link normalizeTextForConfidence}. */
export const IMPERATIVE_DELTA = 0.2;

/** STRUCTURED_THREAD_REPLY (+0.2): Jira-anchored threaded reply (metadata). */
export const THREAD_REPLY_DELTA = 0.2;

/** SPECULATIVE (−0.3): hedging language after normalization (PRD literals). */
export const SPECULATIVE_DELTA = -0.3;

/**
 * Fixed-locale lowercasing for deterministic matching (NFR1). No `toLocaleLowerCase()` without locale.
 */
export function normalizeTextForConfidence(text: string): string {
  return text.toLocaleLowerCase('en-US');
}

/**
 * Normalized Slack `payload.text` patterns (PRD §6):
 * - Imperative: whole words `done`, `set`, `approve` (ASCII `\b` boundaries on normalized lowercase text).
 * - Speculative: whole word `maybe`, or phrase `i think` (conservative — not bare `think`).
 */
const IMPERATIVE_PATTERN = /\b(done|set|approve)\b/;
const SPECULATIVE_MAYBE_PATTERN = /\bmaybe\b/;
const SPECULATIVE_I_THINK_PATTERN = /\bi think\b/;

function readSlackText(payload: Record<string, unknown>): string {
  const t = payload.text;
  return typeof t === 'string' ? t : '';
}

function hasStructuredThreadReply(event: CanonicalEvent): boolean {
  if (event.eventType !== 'SlackSignalEvent' || event.jiraId === null) {
    return false;
  }
  const { ts, threadTs } = event.payload;
  if (typeof ts !== 'string' || typeof threadTs !== 'string') {
    return false;
  }
  return threadTs !== ts;
}

function scoreSlackEvent(event: CanonicalEvent): number {
  const normalized = normalizeTextForConfidence(readSlackText(event.payload));
  let score = CONFIDENCE_BASE;

  const imperative = IMPERATIVE_PATTERN.test(normalized);
  const threadReply = hasStructuredThreadReply(event);
  const speculative =
    SPECULATIVE_MAYBE_PATTERN.test(normalized) || SPECULATIVE_I_THINK_PATTERN.test(normalized);

  if (imperative) {
    score += IMPERATIVE_DELTA;
  }
  if (threadReply) {
    score += THREAD_REPLY_DELTA;
  }
  if (speculative) {
    score += SPECULATIVE_DELTA;
  }

  const clamped = Math.max(0, Math.min(1, score));
  return Math.round(clamped * 1_000_000) / 1_000_000;
}

/**
 * Feature engine v1 (`weve-ingest-1`): deterministic confidence from payload only — no env, FS, or clocks.
 * JiraEvent / SignalAnchorLinkEvent / SystemGeneratedEvent / OverrideEvent / ManualVerifyEvent / ManualDismissEvent / ManualReconcileEvent → BASE only (no regex on JSON).
 */
export function defaultConfidenceResolver(event: CanonicalEvent): number {
  if (event.eventType === 'SlackSignalEvent') {
    return scoreSlackEvent(event);
  }
  // OverrideEvent + Manual*Event rows do not alter confidence (FR14).
  return CONFIDENCE_BASE;
}
