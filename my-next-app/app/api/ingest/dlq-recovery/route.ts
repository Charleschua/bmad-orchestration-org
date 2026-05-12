import type { NextRequest } from 'next/server';

import { EventLogRepository } from '@/lib/db/event-log/repository';
import { DLQ_THREAD_JIRA, DLQ_THREAD_SLACK } from '@/lib/ingestion/constants';
import { buildDlqRecoveryEvent } from '@/lib/ingestion/dlq';

export const runtime = 'nodejs';

/**
 * POST /api/ingest/dlq-recovery
 *
 * Operator-only endpoint to record an append-only recovery event for a DLQ row.
 * Secured by `x-weve-dlq-recovery-secret` matching `DLQ_RECOVERY_SECRET` env var.
 *
 * After posting a recovery event, the operator should re-ingest the repaired vendor
 * payload via the normal ingest route. The recovery event must precede the re-ingest
 * so the audit chain is intact.
 *
 * Request body:
 * {
 *   vendor: 'slack' | 'jira';
 *   dlqSignalId: string;       // signal_id of the DLQ row being recovered
 *   dlqIngestSeq?: string;     // ingest_seq of the DLQ row (optional, for traceability)
 *   note: string;              // what was repaired
 *   repairedPayloadPreview?: string;  // optional excerpt for audit
 * }
 */
export async function POST(req: NextRequest): Promise<Response> {
  const secret = process.env.DLQ_RECOVERY_SECRET;
  if (secret) {
    if (req.headers.get('x-weve-dlq-recovery-secret') !== secret) {
      return Response.json({ error: 'dlq_recovery_secret_invalid' }, { status: 401 });
    }
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return Response.json({ error: 'cannot_read_body' }, { status: 400 });
  }

  if (!rawBody) {
    return Response.json({ error: 'empty_body' }, { status: 400 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: 'invalid_json' }, { status: 400 });
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return Response.json({ error: 'invalid_shape' }, { status: 400 });
  }

  const body = parsed as Record<string, unknown>;
  const { vendor, dlqSignalId, dlqIngestSeq, note, repairedPayloadPreview } = body;

  if (vendor !== 'slack' && vendor !== 'jira') {
    return Response.json({ error: 'vendor_required_slack_or_jira' }, { status: 400 });
  }
  if (typeof dlqSignalId !== 'string' || !dlqSignalId.trim()) {
    return Response.json({ error: 'dlqSignalId_required' }, { status: 400 });
  }
  if (typeof note !== 'string' || !note.trim()) {
    return Response.json({ error: 'note_required' }, { status: 400 });
  }

  const repo = new EventLogRepository();
  const dlqRow = await repo.readBySignalId(dlqSignalId.trim());
  if (dlqRow === null) {
    return Response.json({ error: 'dlq_not_found' }, { status: 404 });
  }
  if (dlqRow.eventType !== 'SystemGeneratedEvent') {
    return Response.json({ error: 'not_dlq_signal' }, { status: 400 });
  }
  const dlqPayload = dlqRow.payload;
  if (
    typeof dlqPayload !== 'object' ||
    dlqPayload === null ||
    Array.isArray(dlqPayload) ||
    (dlqPayload as { subsystem?: string }).subsystem !== 'ingestion_dlq'
  ) {
    return Response.json({ error: 'not_dlq_row' }, { status: 400 });
  }
  const expectedThread = vendor === 'slack' ? DLQ_THREAD_SLACK : DLQ_THREAD_JIRA;
  if (dlqRow.threadId !== expectedThread) {
    return Response.json({ error: 'dlq_vendor_thread_mismatch' }, { status: 400 });
  }
  const payloadVendor = (dlqPayload as { vendor?: string }).vendor;
  if (payloadVendor !== vendor) {
    return Response.json({ error: 'dlq_vendor_mismatch' }, { status: 400 });
  }

  const event = buildDlqRecoveryEvent(
    vendor,
    dlqSignalId.trim(),
    typeof dlqIngestSeq === 'string' ? dlqIngestSeq : undefined,
    note.trim(),
    typeof repairedPayloadPreview === 'string' ? repairedPayloadPreview : undefined,
  );

  const row = await repo.append(event);
  return Response.json(
    {
      status: 200,
      duplicate: row === null,
      ...(row !== null ? { ingestSeq: row.ingestSeq.toString() } : {}),
    },
    { status: 200 },
  );
}
