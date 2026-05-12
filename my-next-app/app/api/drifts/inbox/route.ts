import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DEFAULT_INBOX_RULE_VERSION, DEFAULT_THREAD_LIMIT } from '@/lib/drift/inbox-mapper';
import { loadActiveDriftInboxItems } from '@/lib/drift/load-active-drifts';

export const runtime = 'nodejs';

const MAX_RULE_VERSION_LEN = 64;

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
  const envDefault = process.env.RULE_VERSION?.trim() || DEFAULT_INBOX_RULE_VERSION;
  const rawRuleVersion = url.searchParams.get('ruleVersion')?.trim() ?? '';
  const ruleVersion =
    rawRuleVersion.length > 0 && rawRuleVersion.length <= MAX_RULE_VERSION_LEN
      ? rawRuleVersion
      : envDefault;
  const threadLimit = parsePositiveInt(url.searchParams.get('threadLimit'), DEFAULT_THREAD_LIMIT, 500);

  try {
    const repo = new EventLogRepository();
    const drifts = await loadActiveDriftInboxItems({ repo, ruleVersion, threadLimit });
    return Response.json({ ruleVersion, drifts });
  } catch (e) {
    console.error('[api/drifts/inbox] failed', e);
    return Response.json({ error: 'inbox_load_failed' }, { status: 503 });
  }
}
