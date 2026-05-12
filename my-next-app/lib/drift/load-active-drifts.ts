import { EventLogRepository } from '@/lib/db/event-log/repository';
import type { DriftEpochProjectionRow } from '@/lib/evaluation/epoch-types';
import { projectDriftEpochs } from '@/lib/evaluation/epoch-projection';
import { buildDriftInboxItem, DEFAULT_INBOX_RULE_VERSION, DEFAULT_THREAD_LIMIT, resolveJiraKeyFromEvents } from '@/lib/drift/inbox-mapper';
import type { DriftInboxItemDto } from '@/lib/drift/inbox-types';
import { filterEvaluableEvents, sortEventsForEvaluation } from '@/lib/evaluation/quarantine-eligibility';

type LoadArgs = {
  repo: EventLogRepository;
  ruleVersion?: string;
  /** Max distinct threads to scan (newest activity first). */
  threadLimit?: number;
};

/**
 * Disposable projection: rebuild open drifts from the log (architecture — not a separate truth store).
 */
export async function loadActiveDriftInboxItems(args: LoadArgs): Promise<DriftInboxItemDto[]> {
  const ruleVersion = args.ruleVersion ?? DEFAULT_INBOX_RULE_VERSION;
  const threadLimit = args.threadLimit ?? DEFAULT_THREAD_LIMIT;
  const repo = args.repo;
  const threadIds = await repo.listThreadIdsByRecentActivity(threadLimit);
  const pending: Array<{ row: DriftEpochProjectionRow; jiraKey: string }> = [];

  for (const threadId of threadIds) {
    try {
      const raw = await repo.readByThread(threadId);
      const ordered = sortEventsForEvaluation(raw);
      const evaluable = filterEvaluableEvents(ordered);
      if (evaluable.length === 0) {
        continue;
      }
      const jiraKey = resolveJiraKeyFromEvents(evaluable);
      const { epochs } = projectDriftEpochs({ events: evaluable, ruleVersion });
      for (const row of epochs) {
        if (row.status === 'Active' || row.status === 'Actionable') {
          pending.push({ row, jiraKey });
        }
      }
    } catch (err) {
      console.warn('[loadActiveDriftInboxItems] skipped thread due to error', threadId, err);
    }
  }

  pending.sort((a, b) => (b.row.lastTransitionAtMs ?? 0) - (a.row.lastTransitionAtMs ?? 0));

  return pending.map(({ row, jiraKey }) => buildDriftInboxItem(row, jiraKey));
}
