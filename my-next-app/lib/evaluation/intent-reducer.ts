import type { CanonicalEvent, EventType } from '@/lib/db/event-log/types';

import type { ConfidenceResolver } from '@/lib/evaluation/confidence';
import { FIELD_KEYS, type FieldKey } from '@/lib/evaluation/field-key';
import { extractJiraFieldContributions } from '@/lib/evaluation/jira-field-extract';
import { sortEventsForEvaluation } from '@/lib/evaluation/quarantine-eligibility';
import { extractSlackFieldCandidates } from '@/lib/evaluation/slack-field-extract';

/** Single winning contribution for one {@link FieldKey}. */
export type IntentFieldWinner = {
  value: string;
  winningSignalId: string;
  sourceEventType: EventType;
  ruleVersion: string;
  confidence: number;
};

export type FieldIntentVectorResult = {
  vectors: Partial<Record<FieldKey, IntentFieldWinner>>;
};

export type IntentCandidate = {
  fieldKey: FieldKey;
  value: string;
  signalId: string;
  eventType: EventType;
  eventTimestamp: Date;
  confidence: number;
  ruleVersion: string;
};

function intentSourceTier(eventType: EventType): number {
  if (eventType === 'JiraEvent') return 2;
  if (eventType === 'SlackSignalEvent') return 1;
  return 0;
}

/**
 * Total order over competing {@link IntentCandidate}s on the **same field**,
 * after excluding below-floor confidence. Returns > 0 when `a` dominates `b`.
 *
 * Normative precedence (architecture §5 / PRD §5 / Story 3-1 Dev Notes):
 * 1. **Source class** — `JiraEvent` (tier 2) strictly outranks `SlackSignalEvent` (tier 1);
 *    explicit Jira anchor beats implicit Slack-derived text.
 * 2. **Confidence** — higher {@link ConfidenceResolver} score wins.
 * 3. **Event timestamp** — later `eventTimestamp` wins (evaluation/replay order).
 * 4. **Signal ID** — lexicographically greater UUID string breaks remaining ties.
 *
 * NaN confidence (from a misbehaving resolver) is treated as equal, falling through
 * to timestamp and signal-ID tie-break rather than producing non-deterministic sort order.
 */
export function compareCandidatePrecedence(a: IntentCandidate, b: IntentCandidate): number {
  const src = intentSourceTier(a.eventType) - intentSourceTier(b.eventType);
  if (src !== 0) {
    return src;
  }

  const c = a.confidence - b.confidence;
  if (!isNaN(c) && c !== 0) {
    return c;
  }

  const ta = a.eventTimestamp.getTime();
  const tb = b.eventTimestamp.getTime();
  if (ta !== tb) {
    return ta - tb;
  }

  return a.signalId.localeCompare(b.signalId);
}

function slackTextPayload(event: CanonicalEvent): string {
  const t = event.payload.text;
  return typeof t === 'string' ? t : '';
}

/** Field-level candidates from one canonical row (paths are independent across fields). */
function candidatesFromEvent(
  event: CanonicalEvent,
  confVal: number,
): Partial<Record<FieldKey, IntentCandidate>> {
  const partial: Partial<Record<FieldKey, IntentCandidate>> = {};

  const make = (
    fieldKey: FieldKey,
    value: string,
    eventType: EventType,
  ): IntentCandidate => ({
    fieldKey,
    value,
    eventType,
    signalId: event.signalId,
    eventTimestamp: event.eventTimestamp,
    confidence: confVal,
    ruleVersion: event.ruleVersion,
  });

  if (event.eventType === 'JiraEvent') {
    const jira = extractJiraFieldContributions(event);
    for (const fieldKey of FIELD_KEYS) {
      const val = jira[fieldKey];
      if (val !== undefined && val !== '') {
        partial[fieldKey] = make(fieldKey, val, 'JiraEvent');
      }
    }
    return partial;
  }

  if (event.eventType === 'SlackSignalEvent') {
    const slackFields = extractSlackFieldCandidates(slackTextPayload(event));
    for (const fieldKey of FIELD_KEYS) {
      const val = slackFields[fieldKey];
      if (val !== undefined && val !== '') {
        partial[fieldKey] = make(fieldKey, val, 'SlackSignalEvent');
      }
    }
  }

  return partial;
}

/**
 * Computes deterministic per-field winners from an evaluable / ordered replay stream for one rule version.
 *
 * @param events - Must be the pre-filtered evaluable stream (output of `filterEvaluableEvents`).
 *   Passing raw/unfiltered events may include quarantined `SlackSignalEvent` rows that produce
 *   intent candidates violating the quarantine model.
 */
export function reduceFieldIntentVector(args: {
  events: CanonicalEvent[];
  ruleVersion: string;
  confidence: ConfidenceResolver;
}): FieldIntentVectorResult {
  const sortedAll = sortEventsForEvaluation(args.events);
  const ordered = sortedAll.filter((e) => e.ruleVersion === args.ruleVersion);

  const winners: Partial<Record<FieldKey, IntentCandidate>> = {};

  for (const event of ordered) {
    const confVal = args.confidence(event);
    if (confVal < 0.5) {
      continue;
    }

    const cands = candidatesFromEvent(event, confVal);

    for (const fieldKey of FIELD_KEYS) {
      const cand = cands[fieldKey];
      if (cand === undefined) {
        continue;
      }

      const prevWin = winners[fieldKey];
      if (prevWin === undefined || compareCandidatePrecedence(cand, prevWin) > 0) {
        winners[fieldKey] = cand;
      }
    }
  }

  const vectors: Partial<Record<FieldKey, IntentFieldWinner>> = {};
  for (const fieldKey of FIELD_KEYS) {
    const w = winners[fieldKey];
    if (w === undefined) {
      continue;
    }
    vectors[fieldKey] = {
      value: w.value,
      winningSignalId: w.signalId,
      sourceEventType: w.eventType,
      ruleVersion: w.ruleVersion,
      confidence: w.confidence,
    };
  }

  return { vectors };
}
