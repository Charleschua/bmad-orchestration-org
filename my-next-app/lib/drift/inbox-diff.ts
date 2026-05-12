import type { DriftInboxItemDto } from '@/lib/drift/inbox-types';

/** Deterministic summary of visible card fields for merge/highlight (NFR1). */
export function driftInboxFingerprint(d: DriftInboxItemDto): string {
  return JSON.stringify({
    id: d.id,
    title: d.title,
    summary: d.summary,
    statusLabel: d.statusLabel,
    severity: d.severity,
    suggestedAction: d.suggestedAction,
    jiraKey: d.jiraKey,
  });
}

/**
 * Polite live-region message after an inbox refresh (AC3).
 * Includes a monotonic serial so screen readers re-announce identical counts.
 */
export function buildInboxAnnouncement(count: number, serial: number): string {
  return `Drift list refreshed, ${count} open drift${count === 1 ? '' : 's'} · ${serial}`;
}

/**
 * IDs to softly highlight: new drifts or rows whose fingerprint changed.
 * Order matches `next` for stable UX; does not imply DOM reorder.
 */
export function driftIdsToPulse(prev: DriftInboxItemDto[], next: DriftInboxItemDto[]): string[] {
  const prevFp = new Map(prev.map((d) => [d.id, driftInboxFingerprint(d)]));
  const ids: string[] = [];
  for (const d of next) {
    const fp = driftInboxFingerprint(d);
    const old = prevFp.get(d.id);
    if (old === undefined || old !== fp) {
      ids.push(d.id);
    }
  }
  return ids;
}
