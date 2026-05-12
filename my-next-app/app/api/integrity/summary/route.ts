import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DEFAULT_THREAD_LIMIT } from '@/lib/drift/inbox-mapper';
import { loadIntegritySummaryForInboxScan } from '@/lib/drift/load-integrity-summary';

export const runtime = 'nodejs';

function parsePositiveInt(v: string | null, fallback: number, max: number): number {
  if (v === null || v.trim() === '') {
    return fallback;
  }
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n < 1) {
    return fallback;
  }
  return Math.min(n, max);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const threadLimit = parsePositiveInt(url.searchParams.get('threadLimit'), DEFAULT_THREAD_LIMIT, 500);

  try {
    const repo = new EventLogRepository();
    const body = await loadIntegritySummaryForInboxScan({ repo, threadLimit });
    return Response.json(body);
  } catch (e) {
    console.error('[api/integrity/summary]', e);
    return Response.json({ error: 'integrity_summary_failed' }, { status: 503 });
  }
}
