import type { CanonicalEvent } from '@/lib/db/event-log/types';

import { FIELD_KEYS, type FieldKey } from '@/lib/evaluation/field-key';
import { extractJiraFieldContributions } from '@/lib/evaluation/jira-field-extract';
import { compareStrings } from '@/lib/utils/compare-strings';

/**
 * Latest Jira snapshot per field over an **evaluation-ordered** stream: each `JiraEvent`
 * contributes via `extractJiraFieldContributions`; later event wins; tie-break later `signal_id`
 * lexicographically (matches intent-tier ordering for Jira vs Jira).
 */
export function latestJiraFieldSnapshot(
  threadEventsEvaluationOrder: CanonicalEvent[],
): Partial<Record<FieldKey, string>> {
  const snapshot: Partial<Record<FieldKey, string>> = {};
  const winnerMeta: Partial<Record<FieldKey, { t: number; signalId: string }>> = {};

  for (const e of threadEventsEvaluationOrder) {
    if (e.eventType !== 'JiraEvent') {
      continue;
    }
    const contrib = extractJiraFieldContributions(e);
    const t = e.eventTimestamp.getTime();
    for (const f of FIELD_KEYS) {
      const v = contrib[f];
      if (v === undefined) {
        continue;
      }
      const prev = winnerMeta[f];
      if (
        prev === undefined ||
        t > prev.t ||
        (t === prev.t && compareStrings(e.signalId, prev.signalId) > 0)
      ) {
        snapshot[f] = v;
        winnerMeta[f] = { t, signalId: e.signalId };
      }
    }
  }

  return snapshot;
}

/** Last non-null `jiraId` in evaluation order (PRD §4 anchor resolved). */
export function latestResolvedJiraId(threadEventsEvaluationOrder: CanonicalEvent[]): string | null {
  let jira: string | null = null;
  for (const e of threadEventsEvaluationOrder) {
    if (e.jiraId !== null && e.jiraId.trim().length > 0) {
      jira = e.jiraId.trim();
    }
  }
  return jira;
}
