import type { CanonicalEvent, NewEvent } from '@/lib/db/event-log/types';
import { INGEST_RULE_VERSION, INGEST_SCHEMA_VERSION } from '@/lib/ingestion/constants';
import { deterministicSignalId } from '@/lib/ingestion/deterministic-id';
import { IngestionValidationError } from '@/lib/ingestion/errors';
import { UUID_RE } from '@/lib/utils/uuid';

export function buildAnchorLinkEvent(args: {
  target: CanonicalEvent;
  jiraId: string;
  eventTimestamp: Date;
}): NewEvent {
  const { target, jiraId, eventTimestamp } = args;
  const trimmed = jiraId.trim();
  if (trimmed.length === 0) {
    throw new IngestionValidationError('ANCHOR_LINK_SHAPE', 'jiraId must be non-empty after trimming');
  }
  if (target.eventType !== 'SlackSignalEvent') {
    throw new IngestionValidationError('ANCHOR_TARGET_NOT_SLACK', 'anchor target must be SlackSignalEvent');
  }
  if (target.jiraId !== null) {
    throw new IngestionValidationError(
      'ANCHOR_ALREADY_LINKED',
      `anchor target signal_id=${target.signalId} is already linked to jiraId=${target.jiraId}`,
    );
  }
  if (eventTimestamp.getTime() < target.eventTimestamp.getTime()) {
    throw new IngestionValidationError(
      'ANCHOR_LINK_TIMESTAMP',
      'anchor link event_timestamp must be >= target SlackSignalEvent.event_timestamp',
    );
  }
  const signalId = deterministicSignalId('anchor-link-v1', `${target.signalId}|${trimmed}`);
  return {
    signalId,
    eventTimestamp,
    threadId: target.threadId,
    jiraId: trimmed,
    eventType: 'SignalAnchorLinkEvent',
    payload: {
      targetSignalId: target.signalId,
      jiraId: trimmed,
    },
    ruleVersion: INGEST_RULE_VERSION,
    schemaVersion: INGEST_SCHEMA_VERSION,
  };
}

export function parseAnchorLinkBody(raw: unknown): { targetSignalId: string; jiraId: string } {
  if (typeof raw !== 'object' || raw === null) {
    throw new IngestionValidationError('ANCHOR_LINK_SHAPE', 'body must be a JSON object');
  }
  const o = raw as Record<string, unknown>;
  const targetSignalId = o.targetSignalId;
  const jiraId = o.jiraId;
  if (typeof targetSignalId !== 'string' || !UUID_RE.test(targetSignalId)) {
    throw new IngestionValidationError('ANCHOR_LINK_SHAPE', 'targetSignalId must be a UUID string');
  }
  if (typeof jiraId !== 'string' || jiraId.trim().length === 0) {
    throw new IngestionValidationError('ANCHOR_LINK_SHAPE', 'jiraId must be a non-empty string');
  }
  return { targetSignalId, jiraId: jiraId.trim() };
}
