import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DEFAULT_THREAD_LIMIT } from '@/lib/drift/inbox-mapper';
import type { ThreadIntegrityRow } from '@/lib/drift/integrity-messaging';

export type IntegritySummaryBody = {
  threads: ThreadIntegrityRow[];
  anyFailed: boolean;
};

/**
 * Bounded scan: same thread discovery order as inbox (`listThreadIdsByRecentActivity`).
 */
export async function loadIntegritySummaryForInboxScan(args: {
  repo: EventLogRepository;
  threadLimit?: number;
}): Promise<IntegritySummaryBody> {
  const limit = args.threadLimit ?? DEFAULT_THREAD_LIMIT;
  const threadIds = await args.repo.listThreadIdsByRecentActivity(limit);
  const threads: ThreadIntegrityRow[] = [];

  for (const threadId of threadIds) {
    try {
      const r = await args.repo.verifyThreadIntegrity(threadId);
      threads.push({
        threadId,
        ok: r.ok,
        firstBadIngestSeq: r.firstBadIngestSeq !== undefined ? r.firstBadIngestSeq.toString() : undefined,
      });
    } catch (err) {
      console.warn('[integrity summary] verify failed', threadId, err);
      threads.push({ threadId, ok: false, firstBadIngestSeq: undefined });
    }
  }

  return { threads, anyFailed: threads.some((t) => !t.ok) };
}
