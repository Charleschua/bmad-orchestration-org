import { INGEST_RULE_VERSION, INGEST_SCHEMA_VERSION } from '@/lib/ingestion/constants';
import { deterministicSignalId } from '@/lib/ingestion/deterministic-id';
import { IngestionValidationError } from '@/lib/ingestion/errors';
import type { NewEvent } from '@/lib/db/event-log/types';

function slackTsToDate(ts: string): Date {
  const n = parseFloat(ts);
  if (!Number.isFinite(n)) {
    throw new IngestionValidationError(
      'INGEST_SLACK_EVENT',
      `slack event ts is not numeric: ${ts}`,
    );
  }
  return new Date(Math.floor(n * 1000));
}

/** Match classic Jira issue keys (e.g. WEVE-42). */
export function extractJiraKeysFromText(text: string): string[] {
  const re = /\b[A-Z][A-Z0-9_]+-\d+\b/g;
  return [...text.matchAll(re)].map((m) => m[0]!);
}

export function normalizeSlackWebhook(body: unknown): NewEvent {
  if (typeof body !== 'object' || body === null) {
    throw new IngestionValidationError('INGEST_SLACK_SHAPE', 'slack body must be an object');
  }
  const root = body as Record<string, unknown>;
  if (root.type !== 'event_callback') {
    throw new IngestionValidationError(
      'INGEST_SLACK_EVENT',
      `expected type "event_callback", got ${String(root.type)}`,
    );
  }
  const teamId = typeof root.team_id === 'string' ? root.team_id : null;
  if (teamId === null || teamId.length === 0) {
    throw new IngestionValidationError('INGEST_SLACK_SHAPE', 'team_id must be a non-empty string');
  }
  const ev = root.event;
  if (typeof ev !== 'object' || ev === null) {
    throw new IngestionValidationError('INGEST_SLACK_SHAPE', 'event must be an object');
  }
  const event = ev as Record<string, unknown>;
  const channel = typeof event.channel === 'string' ? event.channel : '';
  const ts = typeof event.ts === 'string' ? event.ts : '';
  if (!channel || !ts) {
    throw new IngestionValidationError(
      'INGEST_SLACK_SHAPE',
      'event.channel and event.ts are required strings',
    );
  }

  const threadTs = typeof event.thread_ts === 'string' && event.thread_ts.length > 0 ? event.thread_ts : ts;
  const text = typeof event.text === 'string' ? event.text : '';
  const jiraKeys = extractJiraKeysFromText(text);
  const jiraId = jiraKeys[0] ?? null;

  const threadId = `slack:${teamId}:${channel}:${threadTs}`;
  const uniqueKey = `${teamId}|${channel}|${ts}|${threadTs}|${String(event.type ?? 'message')}`;
  const signalId = deterministicSignalId('slack-ingest-v1', uniqueKey);

  return {
    signalId,
    eventTimestamp: slackTsToDate(ts),
    threadId,
    jiraId,
    eventType: 'SlackSignalEvent',
    payload: {
      vendor: 'slack',
      teamId,
      channel,
      ts,
      threadTs,
      messageType: typeof event.type === 'string' ? event.type : 'unknown',
      text,
      ...(typeof event.user === 'string' ? { user: event.user } : {}),
      anchor: {
        jiraKeys,
        primaryJiraKey: jiraId,
      },
      ...(jiraId === null
        ? { quarantine: { state: 'active' as const, reason: 'no_jira_anchor' as const } }
        : {}),
      rawEvent: event,
    },
    ruleVersion: INGEST_RULE_VERSION,
    schemaVersion: INGEST_SCHEMA_VERSION,
  };
}
