import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DEFAULT_INBOX_RULE_VERSION } from '@/lib/drift/inbox-mapper';
import { loadDriftDetail } from '@/lib/drift/load-drift-detail';
import { MAX_RULE_VERSION_LEN, RULE_VERSION_PATTERN } from '@/lib/drift/drift-api-constants';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return Response.json({ error: 'bad_request' }, { status: 400 });
  }

  const epochId = url.searchParams.get('epochId')?.trim() ?? '';
  if (epochId.length === 0) {
    return Response.json({ error: 'epoch_id_required' }, { status: 400 });
  }

  const envDefault = process.env.RULE_VERSION?.trim() || DEFAULT_INBOX_RULE_VERSION;
  const rawRv = url.searchParams.get('ruleVersion')?.trim() ?? '';
  const ruleVersion =
    rawRv.length > 0 && rawRv.length <= MAX_RULE_VERSION_LEN && RULE_VERSION_PATTERN.test(rawRv)
      ? rawRv
      : envDefault;

  try {
    const repo = new EventLogRepository();
    const result = await loadDriftDetail({ epochId, ruleVersion, repo });
    if (!result.ok) {
      return Response.json({ error: result.code }, { status: 404 });
    }
    return Response.json(result.data);
  } catch (e) {
    console.error('[api/drifts/detail]', e);
    return Response.json({ error: 'detail_load_failed' }, { status: 503 });
  }
}
