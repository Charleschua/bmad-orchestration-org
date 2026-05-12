import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DEFAULT_INBOX_RULE_VERSION } from '@/lib/drift/inbox-mapper';
import { loadDriftDetail } from '@/lib/drift/load-drift-detail';
import { MAX_RULE_VERSION_LEN, RULE_VERSION_PATTERN } from '@/lib/drift/drift-api-constants';
import { DriftDetailView } from '@/app/components/DriftDetailView';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ epochId: string }>;
  searchParams: Promise<{ forensic?: string; ruleVersion?: string | string[] }>;
};

function parseForensic(v: string | undefined): boolean {
  return v === '1' || v === 'true';
}

function resolveStringParam(v: string | string[] | undefined): string {
  if (Array.isArray(v)) return v[0]?.trim() ?? '';
  return v?.trim() ?? '';
}

export default async function DriftDetailPage({ params, searchParams }: PageProps) {
  const { epochId: rawParam } = await params;
  const sp = await searchParams;

  let epochId: string;
  try {
    epochId = decodeURIComponent(rawParam);
  } catch {
    notFound();
  }

  const forensic = parseForensic(resolveStringParam(sp.forensic));

  const envDefault = process.env.RULE_VERSION?.trim() || DEFAULT_INBOX_RULE_VERSION;
  const rawRv = resolveStringParam(sp.ruleVersion);
  const ruleVersion =
    rawRv.length > 0 && rawRv.length <= MAX_RULE_VERSION_LEN && RULE_VERSION_PATTERN.test(rawRv)
      ? rawRv
      : envDefault;

  let result: Awaited<ReturnType<typeof loadDriftDetail>>;
  try {
    const repo = new EventLogRepository();
    result = await loadDriftDetail({ epochId, ruleVersion, repo });
  } catch (e) {
    console.error('[drifts/detail page]', e);
    throw e;
  }

  if (!result.ok) {
    notFound();
  }

  return <DriftDetailView data={result.data} forensic={forensic} />;
}
