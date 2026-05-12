import { IngestionValidationError } from '@/lib/ingestion/errors';
import { normalizeJiraWebhook } from '@/lib/ingestion/jira/normalize';

const BASE = {
  webhookEvent: 'jira:issue_updated',
  timestamp: 1715000000123,
  issue: {
    key: 'WEVE-7',
    fields: {
      summary: 'Forensic parity',
      status: { id: '100', name: 'In Progress' },
      assignee: { accountId: 'a1', displayName: 'Alex' },
      duedate: '2026-06-01',
    },
  },
};

describe('normalizeJiraWebhook', () => {
  it('maps Jira issue_updated payload to JiraEvent with field snapshot', () => {
    const e = normalizeJiraWebhook(BASE);
    expect(e.eventType).toBe('JiraEvent');
    expect(e.jiraId).toBe('WEVE-7');
    expect(e.threadId).toBe('jira:WEVE-7');
    expect(e.eventTimestamp.getTime()).toBe(1715000000123);
    expect(e.payload.fields).toEqual({
      summary: 'Forensic parity',
      status: { id: '100', name: 'In Progress' },
      assignee: { accountId: 'a1', displayName: 'Alex' },
      duedate: '2026-06-01',
    });
  });

  it('falls back to issue.updated when root.timestamp is absent', () => {
    const { timestamp: _omit, ...body } = BASE as Record<string, unknown>;
    const bodyWithUpdated = {
      ...body,
      issue: { ...BASE.issue, updated: '2024-05-07T00:00:00.456Z' },
    };
    const e = normalizeJiraWebhook(bodyWithUpdated);
    expect(e.eventTimestamp.toISOString()).toBe('2024-05-07T00:00:00.456Z');
  });

  it('rejects when both timestamp and issue.updated are absent', () => {
    const { timestamp: _omit, ...body } = BASE as Record<string, unknown>;
    expect(() => normalizeJiraWebhook(body)).toThrow(IngestionValidationError);
  });

  it('rejects negative root.timestamp and falls back to issue.updated', () => {
    const body = { ...BASE, timestamp: -1, issue: { ...BASE.issue, updated: '2024-05-07T00:00:00.000Z' } };
    const e = normalizeJiraWebhook(body);
    expect(e.eventTimestamp.toISOString()).toBe('2024-05-07T00:00:00.000Z');
  });

  it('captures null assignee in field snapshot', () => {
    const body = { ...BASE, issue: { ...BASE.issue, fields: { ...BASE.issue.fields, assignee: null } } };
    const e = normalizeJiraWebhook(body);
    expect((e.payload.fields as Record<string, unknown>).assignee).toBeNull();
  });

  it('treats array assignee as null in field snapshot', () => {
    const body = { ...BASE, issue: { ...BASE.issue, fields: { ...BASE.issue.fields, assignee: [] } } };
    const e = normalizeJiraWebhook(body);
    expect((e.payload.fields as Record<string, unknown>).assignee).toBeNull();
  });

  it('rejects null body', () => {
    expect(() => normalizeJiraWebhook(null)).toThrow(IngestionValidationError);
  });

  it('rejects missing issue object', () => {
    expect(() => normalizeJiraWebhook({ webhookEvent: 'jira:issue_updated', timestamp: 1715000000123 })).toThrow(IngestionValidationError);
  });

  it('rejects missing issue.key', () => {
    const { key: _omit, ...fieldsNoKey } = BASE.issue as Record<string, unknown>;
    expect(() => normalizeJiraWebhook({ ...BASE, issue: fieldsNoKey })).toThrow(IngestionValidationError);
  });

  it('rejects missing issue.fields', () => {
    const { fields: _omit, ...issueNoFields } = BASE.issue as Record<string, unknown>;
    expect(() => normalizeJiraWebhook({ ...BASE, issue: issueNoFields })).toThrow(IngestionValidationError);
  });

  it('signal_id is deterministic for identical events', () => {
    const e1 = normalizeJiraWebhook(BASE);
    const e2 = normalizeJiraWebhook(BASE);
    expect(e1.signalId).toBe(e2.signalId);
  });
});
