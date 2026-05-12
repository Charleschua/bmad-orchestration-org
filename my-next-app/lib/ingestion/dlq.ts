import { randomUUID } from 'node:crypto';

import type { NewEvent } from '@/lib/db/event-log/types';

import {
  DLQ_THREAD_JIRA,
  DLQ_THREAD_SLACK,
  INGEST_RULE_VERSION,
  INGEST_SCHEMA_VERSION,
} from '@/lib/ingestion/constants';
import { dlqSignalId } from '@/lib/ingestion/deterministic-id';
import type { IngestErrorCode } from '@/lib/ingestion/errors';

const SNIP = 4096;

function snippet(raw: string): string {
  if (raw.length <= SNIP) return raw;
  return `${raw.slice(0, SNIP)}…`;
}

/** Structured payload for DLQ rows (subsystem: 'ingestion_dlq'). */
export type DlqEventPayload = {
  subsystem: 'ingestion_dlq';
  vendor: 'slack' | 'jira';
  errorCode: IngestErrorCode;
  detail: string;
  rawPreview?: string;
};

/** Append-only DLQ row as SystemGeneratedEvent (subsystem: ingestion_dlq). */
export function buildDlqEvent(
  vendor: 'slack' | 'jira',
  code: IngestErrorCode,
  detail: string,
  rawBodyText?: string,
): NewEvent {
  const ts = new Date();
  const payload: DlqEventPayload = {
    subsystem: 'ingestion_dlq',
    vendor,
    errorCode: code,
    detail,
    ...(rawBodyText !== undefined ? { rawPreview: snippet(rawBodyText) } : {}),
  };
  return {
    signalId: dlqSignalId(),
    eventTimestamp: ts,
    threadId: vendor === 'slack' ? DLQ_THREAD_SLACK : DLQ_THREAD_JIRA,
    jiraId: null,
    eventType: 'SystemGeneratedEvent',
    payload,
    ruleVersion: INGEST_RULE_VERSION,
    schemaVersion: INGEST_SCHEMA_VERSION,
  };
}

/**
 * Structured payload for DLQ recovery events (subsystem: 'dlq_recovery').
 *
 * Recovery is append-only: this event records that an operator repaired a DLQ item.
 * Normal re-ingest of the repaired vendor payload produces the canonical business event
 * with a new signal_id and must follow the recovery event in the audit trail.
 */
export type DlqRecoveryPayload = {
  subsystem: 'dlq_recovery';
  /** signal_id of the original DLQ row being recovered. */
  dlqSignalId: string;
  /** ingest_seq of the DLQ row as a string (bigint-safe). */
  dlqIngestSeq?: string;
  /** Human-readable note describing what was repaired. */
  note: string;
  /** Optional excerpt of repaired payload for audit purposes. */
  repairedPayloadPreview?: string;
};

/**
 * Build an append-only recovery event for a DLQ row.
 *
 * The recovery event uses `SystemGeneratedEvent` with `subsystem: 'dlq_recovery'`
 * to stay consistent with the ingestion_dlq pattern. It is always written to the
 * same DLQ thread as the original poison event.
 *
 * Ordering guarantee: recovery event is appended before re-ingesting the repaired
 * vendor payload so operators can trace the recovery chain in sequence.
 */
export function buildDlqRecoveryEvent(
  vendor: 'slack' | 'jira',
  dlqSignalIdRef: string,
  dlqIngestSeq: string | undefined,
  note: string,
  repairedPayloadPreview?: string,
): NewEvent {
  const ts = new Date();
  const payload: DlqRecoveryPayload = {
    subsystem: 'dlq_recovery',
    dlqSignalId: dlqSignalIdRef,
    ...(dlqIngestSeq !== undefined ? { dlqIngestSeq } : {}),
    note,
    ...(repairedPayloadPreview !== undefined ? { repairedPayloadPreview } : {}),
  };
  return {
    signalId: randomUUID(),
    eventTimestamp: ts,
    threadId: vendor === 'slack' ? DLQ_THREAD_SLACK : DLQ_THREAD_JIRA,
    jiraId: null,
    eventType: 'SystemGeneratedEvent',
    payload,
    ruleVersion: INGEST_RULE_VERSION,
    schemaVersion: INGEST_SCHEMA_VERSION,
  };
}
