import type { CanonicalEvent } from '@/lib/db/event-log/types';

export type IngestionWatermarkOptions = {
  /** Live-only delay tolerance (e.g. PRD T−5min style) — excludes “too fresh” source timestamps. */
  watermarkMs: number;
  /** Evaluation clock instant (wall / virtual time) when deciding visibility. */
  asOfTimestampMs: number;
};

/**
 * Filters a **globally sorted** stream (use after {@link sortEventsForEvaluation}) to the
 * events visible to live ingestion at `asOfTimestampMs` under `watermarkMs`.
 *
 * A row is kept iff `eventTimestamp.getTime() <= asOfTimestampMs - watermarkMs`.
 * This does not reorder rows; relative order of survivors is unchanged.
 */
export function applyIngestionWatermark(
  sortedEvents: CanonicalEvent[],
  opts: IngestionWatermarkOptions,
): CanonicalEvent[] {
  const cutoff = opts.asOfTimestampMs - opts.watermarkMs;
  return sortedEvents.filter((e) => e.eventTimestamp.getTime() <= cutoff);
}
