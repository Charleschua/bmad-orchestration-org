/**
 * User-facing integrity copy (UX-DR9). Primary line stays non-technical; details belong in `<details>`.
 */

export type ThreadIntegrityRow = {
  threadId: string;
  ok: boolean;
  /** Decimal string when chain break detected. */
  firstBadIngestSeq?: string;
};

export const INTEGRITY_PRIMARY_FAILED =
  'Data integrity issue detected. This view may be incomplete — some items might be missing or stale.';

export const INTEGRITY_PRIMARY_OK = '';

/**
 * Technical lines for collapsed disclosure only (may reference `ingest_seq`; avoid “Merkle” in primary UI).
 */
export function buildIntegrityTechnicalDetails(threads: ThreadIntegrityRow[]): string {
  const bad = threads.filter((t) => !t.ok);
  if (bad.length === 0) {
    return '';
  }
  return bad
    .map((t) => {
      const seq = t.firstBadIngestSeq ?? 'unknown';
      return `thread_id=${t.threadId} first_bad_ingest_seq=${seq}`;
    })
    .join('\n');
}
