import { INGEST_RULE_VERSION, INGEST_SCHEMA_VERSION } from '@/lib/ingestion/constants';
import { deterministicSignalId } from '@/lib/ingestion/deterministic-id';
import { IngestionValidationError } from '@/lib/ingestion/errors';
import type { NewEvent } from '@/lib/db/event-log/types';

type JiraFieldSnapshot = {
  summary?: string;
  status?: { id?: string; name?: string };
  assignee?: { accountId?: string; displayName?: string } | null;
  duedate?: string | null;
};

function snapshotFields(fields: Record<string, unknown>): JiraFieldSnapshot {
  const statusRaw = fields.status;
  let status: JiraFieldSnapshot['status'];
  if (statusRaw !== null && typeof statusRaw === 'object' && !Array.isArray(statusRaw)) {
    const s = statusRaw as Record<string, unknown>;
    status = {
      id: typeof s.id === 'string' ? s.id : undefined,
      name: typeof s.name === 'string' ? s.name : undefined,
    };
  }

  const assigneeRaw = fields.assignee;
  let assignee: JiraFieldSnapshot['assignee'];
  if (assigneeRaw === null) assignee = null;
  else if (Array.isArray(assigneeRaw)) assignee = null;
  else if (typeof assigneeRaw === 'object') {
    const a = assigneeRaw as Record<string, unknown>;
    assignee = {
      accountId: typeof a.accountId === 'string' ? a.accountId : undefined,
      displayName: typeof a.displayName === 'string' ? a.displayName : undefined,
    };
  }

  const due = fields.duedate;
  const duedate =
    typeof due === 'string' || due === null
      ? (due as string | null)
      : undefined;

  let summary: string | undefined;
  if (typeof fields.summary === 'string') summary = fields.summary;

  return { summary, status, assignee, duedate };
}

function eventTimestampFromJira(
  root: Record<string, unknown>,
  issue: Record<string, unknown>,
): Date {
  if (typeof root.timestamp === 'number' && Number.isFinite(root.timestamp) && root.timestamp > 0) {
    return new Date(root.timestamp);
  }
  if (typeof issue.updated === 'string') {
    const ms = Date.parse(issue.updated);
    if (!Number.isNaN(ms)) return new Date(ms);
  }
  throw new IngestionValidationError(
    'INGEST_JIRA_TIMESTAMP',
    'could not derive event_timestamp from timestamp or issue.updated',
  );
}

export function normalizeJiraWebhook(body: unknown): NewEvent {
  if (typeof body !== 'object' || body === null) {
    throw new IngestionValidationError('INGEST_JIRA_SHAPE', 'jira body must be an object');
  }
  const root = body as Record<string, unknown>;
  const issueRaw = root.issue;
  if (typeof issueRaw !== 'object' || issueRaw === null) {
    throw new IngestionValidationError('INGEST_JIRA_ISSUE', 'issue object is required');
  }
  const issue = issueRaw as Record<string, unknown>;
  if (typeof issue.key !== 'string' || issue.key.length === 0) {
    throw new IngestionValidationError('INGEST_JIRA_ISSUE', 'issue.key must be a non-empty string');
  }

  const fieldsRaw = issue.fields;
  if (typeof fieldsRaw !== 'object' || fieldsRaw === null || Array.isArray(fieldsRaw)) {
    throw new IngestionValidationError('INGEST_JIRA_ISSUE', 'issue.fields must be an object');
  }
  const fields = fieldsRaw as Record<string, unknown>;
  const snapshot = snapshotFields(fields);
  const eventTimestamp = eventTimestampFromJira(root, issue);
  const webhookEvent =
    typeof root.webhookEvent === 'string' ? root.webhookEvent : 'unknown';

  const uniqueKey = `${issue.key}|${webhookEvent}|${eventTimestamp.toISOString()}`;
  const signalId = deterministicSignalId('jira-ingest-v1', uniqueKey);
  const threadId = `jira:${issue.key}`;

  return {
    signalId,
    eventTimestamp,
    threadId,
    jiraId: issue.key,
    eventType: 'JiraEvent',
    payload: {
      vendor: 'jira',
      webhookEvent,
      issueKey: issue.key,
      fields: snapshot,
      rawIssue: issue,
    },
    ruleVersion: INGEST_RULE_VERSION,
    schemaVersion: INGEST_SCHEMA_VERSION,
  };
}
