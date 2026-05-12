/**
 * Live vs replay orchestration for forensic evaluation (PRD §8, architecture §8).
 *
 * **Replay** — Process the evaluable subset of the supplied events with a fixed
 * `rule_version`. No wall clock, no environment, no external I/O. Optional watermark
 * fields on the API are accepted for symmetry with live callers but **ignored** when
 * `evaluationMode === 'replay'` so parity stays aligned with FR13.
 *
 * **Live** — Same pure fold. Optional {@link applyIngestionWatermark} runs **after**
 * global sort and **before** quarantine filtering so membership-only effects never
 * change evaluation order within the surviving set (`event_timestamp` ASC,
 * `signal_id` ASC per {@link compareEventsForEvaluationOrder}).
 *
 * **Watermark** — Live-only delay tolerance: hides events whose source timestamp is
 * still inside the ingestion latency window relative to `asOfTimestampMs`. Replay
 * ignores watermark options entirely (AC: replay ≡ full log semantics).
 *
 * @module live-vs-replay
 */

import type { CanonicalEvent } from '@/lib/db/event-log/types';

import { defaultConfidenceResolver } from '@/lib/evaluation/confidence';
import type { EpochProjectionResult } from '@/lib/evaluation/epoch-types';
import { projectDriftEpochs } from '@/lib/evaluation/epoch-projection';
import type { FieldIntentVectorResult } from '@/lib/evaluation/intent-reducer';
import { reduceFieldIntentVector } from '@/lib/evaluation/intent-reducer';
import { filterEvaluableEvents, sortEventsForEvaluation } from '@/lib/evaluation/quarantine-eligibility';
import { applyIngestionWatermark, type IngestionWatermarkOptions } from '@/lib/evaluation/watermark';
import { compareStrings } from '@/lib/utils/compare-strings';

/** Canonical evaluable stream: sort → optional live watermark → quarantine filter. */
export function buildEvaluableEventStream(args: {
  events: CanonicalEvent[];
  evaluationMode: 'replay' | 'live';
  watermark?: IngestionWatermarkOptions;
}): CanonicalEvent[] {
  const sorted = sortEventsForEvaluation(args.events);
  const afterWatermark =
    args.evaluationMode === 'live' && args.watermark !== undefined
      ? applyIngestionWatermark(sorted, args.watermark)
      : sorted;
  return filterEvaluableEvents(afterWatermark);
}

/** Per-thread intent winners; thread ids sorted ascending for stable JSON. */
export type IntentVectorsByThread = Record<string, FieldIntentVectorResult>;

/** Serializable checkpoint: epoch projection + intent vectors (same inputs as Story 3.3 fold). */
export type ForensicEvaluationSnapshot = {
  projection: EpochProjectionResult;
  intentByThreadId: IntentVectorsByThread;
};

function intentVectorsForEvaluableStream(
  evaluable: CanonicalEvent[],
  ruleVersion: string,
): IntentVectorsByThread {
  const byThread = new Map<string, CanonicalEvent[]>();
  for (const e of evaluable) {
    const arr = byThread.get(e.threadId);
    if (arr === undefined) {
      byThread.set(e.threadId, [e]);
    } else {
      arr.push(e);
    }
  }
  const threadIds = [...byThread.keys()].sort(compareStrings);
  const out: IntentVectorsByThread = {};
  for (const tid of threadIds) {
    out[tid] = reduceFieldIntentVector({
      events: byThread.get(tid)!,
      ruleVersion,
      confidence: defaultConfidenceResolver,
    });
  }
  return out;
}

/**
 * Single evaluation path for both live and replay: shared `projectDriftEpochs` +
 * `reduceFieldIntentVector` on the same evaluable stream.
 */
export function evaluateForensicSnapshot(args: {
  events: CanonicalEvent[];
  ruleVersion: string;
  inactivityMs?: number;
  evaluationMode: 'replay' | 'live';
  /** Ignored when `evaluationMode === 'replay'`. */
  watermark?: IngestionWatermarkOptions;
}): ForensicEvaluationSnapshot {
  const evaluable = buildEvaluableEventStream({
    events: args.events,
    evaluationMode: args.evaluationMode,
    watermark: args.evaluationMode === 'replay' ? undefined : args.watermark,
  });

  const projection = projectDriftEpochs({
    events: evaluable,
    ruleVersion: args.ruleVersion,
    inactivityMs: args.inactivityMs,
  });

  const intentByThreadId = intentVectorsForEvaluableStream(evaluable, args.ruleVersion);

  return { projection, intentByThreadId };
}

/** Full evaluable stream in evaluation order (no watermark). */
export function listEvaluableEventsInOrder(events: CanonicalEvent[]): CanonicalEvent[] {
  return buildEvaluableEventStream({ events, evaluationMode: 'replay' });
}
