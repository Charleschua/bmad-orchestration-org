import { EventLogRepository } from '@/lib/db/event-log/repository';
import { projectDriftEpochs } from '@/lib/evaluation/epoch-projection';
import { parseEpochId } from '@/lib/drift/epoch-id';
import { buildDriftDetailPayload } from '@/lib/drift/drift-detail-narrative';
import type { DriftDetailPayload } from '@/lib/drift/drift-detail-types';
import { filterEvaluableEvents, sortEventsForEvaluation } from '@/lib/evaluation/quarantine-eligibility';

export type DriftDetailErrorCode = 'invalid_epoch_id' | 'drift_not_found';

export type LoadDriftDetailResult =
  | { ok: true; data: DriftDetailPayload }
  | { ok: false; code: DriftDetailErrorCode };

export async function loadDriftDetail(args: {
  epochId: string;
  ruleVersion: string;
  repo: EventLogRepository;
}): Promise<LoadDriftDetailResult> {
  const parsed = parseEpochId(args.epochId);
  if (parsed === null) {
    return { ok: false, code: 'invalid_epoch_id' };
  }

  const raw = await args.repo.readByThread(parsed.threadId);
  const ordered = sortEventsForEvaluation(raw);
  const evaluable = filterEvaluableEvents(ordered);
  const { epochs } = projectDriftEpochs({ events: evaluable, ruleVersion: args.ruleVersion });
  const row = epochs.find((e) => e.epochId === args.epochId);

  if (row === undefined) {
    return { ok: false, code: 'drift_not_found' };
  }

  const data = buildDriftDetailPayload({
    epochId: args.epochId,
    ruleVersion: args.ruleVersion,
    row,
    evaluable,
  });
  return { ok: true, data };
}
