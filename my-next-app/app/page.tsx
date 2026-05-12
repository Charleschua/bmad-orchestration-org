import { DriftInboxLive } from '@/app/components/DriftInboxLive';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DEFAULT_INBOX_RULE_VERSION, DEFAULT_THREAD_LIMIT } from '@/lib/drift/inbox-mapper';
import { loadActiveDriftInboxItems } from '@/lib/drift/load-active-drifts';
import { loadIntegritySummaryForInboxScan } from '@/lib/drift/load-integrity-summary';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const ruleVersion = process.env.RULE_VERSION?.trim() || DEFAULT_INBOX_RULE_VERSION;
  const threadLimit = DEFAULT_THREAD_LIMIT;

  let drifts: Awaited<ReturnType<typeof loadActiveDriftInboxItems>>;
  let error: string | null = null;

  try {
    const repo = new EventLogRepository();
    drifts = await loadActiveDriftInboxItems({
      repo,
      ruleVersion,
      threadLimit,
    });
  } catch (e) {
    console.error('[page] drift inbox load failed', e);
    drifts = [];
    error = 'Could not load drifts.';
  }

  let integrity: Awaited<ReturnType<typeof loadIntegritySummaryForInboxScan>>;
  try {
    const repo = new EventLogRepository();
    integrity = await loadIntegritySummaryForInboxScan({ repo, threadLimit });
  } catch (e) {
    console.error('[page] integrity summary failed', e);
    integrity = { threads: [], anyFailed: true };
  }

  return (
    <DriftInboxLive
      initialDrifts={drifts}
      initialError={error}
      ruleVersion={ruleVersion}
      threadLimit={threadLimit}
      integrity={integrity}
    />
  );
}
