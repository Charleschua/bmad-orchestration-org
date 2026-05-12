import type { DriftEpochProjectionRow } from '@/lib/evaluation/epoch-types';
import {
  buildDriftInboxItem,
  fieldToDisplayName,
  resolveJiraKeyFromEvents,
  severityFromEpochConfidence,
  statusToDriftLabel,
  suggestedActionForDrift,
} from '@/lib/drift/inbox-mapper';
import type { CanonicalEvent } from '@/lib/db/event-log/types';

describe('inbox-mapper', () => {
  const baseRow = (): DriftEpochProjectionRow => ({
    epochId: 't1::status::0',
    threadId: 't1',
    field: 'status',
    epochIndex: 0,
    status: 'Active',
    openedAtMs: 1,
    lastTransitionAtMs: 2,
    epochConfidence: 0.9,
    intentValue: 'Done',
    jiraValue: 'In Progress',
  });

  it('maps severity bands from epoch confidence', () => {
    expect(severityFromEpochConfidence(0.9)).toBe('high');
    expect(severityFromEpochConfidence(0.7)).toBe('medium');
    expect(severityFromEpochConfidence(0.4)).toBe('low');
  });

  it('severity maps correctly at exact band boundaries', () => {
    expect(severityFromEpochConfidence(0.85)).toBe('high');
    expect(severityFromEpochConfidence(0.8499)).toBe('medium');
    expect(severityFromEpochConfidence(0.65)).toBe('medium');
    expect(severityFromEpochConfidence(0.6499)).toBe('low');
  });

  it('severity handles invalid confidence values', () => {
    expect(severityFromEpochConfidence(NaN)).toBe('low');
    expect(severityFromEpochConfidence(-0.1)).toBe('low');
  });

  it('maps internal status to UX-DR7 labels', () => {
    expect(statusToDriftLabel('Active')).toBe('Detected');
    expect(statusToDriftLabel('Actionable')).toBe('Needs Attention');
    expect(statusToDriftLabel('Reconciled')).toBe('Resolved');
    expect(statusToDriftLabel('Archived')).toBe('Closed');
  });

  it('suggestedAction differs for Active vs Actionable', () => {
    expect(suggestedActionForDrift('Active')).toBe('Review update');
    expect(suggestedActionForDrift('Actionable')).toBe('Sync with Jira');
  });

  it('buildDriftInboxItem uses plain-language title and summary', () => {
    const dto = buildDriftInboxItem(baseRow(), 'PROJ-1');
    expect(dto.title).toContain('Status');
    expect(dto.title).toContain('PROJ-1');
    expect(dto.summary).toContain('Done');
    expect(dto.summary).toContain('In Progress');
    expect(dto.severity).toBe('high');
    expect(dto.statusLabel).toBe('Detected');
    expect(dto.suggestedAction).toBe('Review update');
    expect(dto.id).toBe('t1::status::0');
  });

  it('resolveJiraKeyFromEvents picks last non-null jira id', () => {
    const t = new Date();
    const ev: CanonicalEvent[] = [
      {
        ingestSeq: 1n,
        signalId: '11111111-1111-4111-8111-111111111111',
        eventTimestamp: t,
        threadId: 't',
        jiraId: 'OLD',
        eventType: 'JiraEvent',
        payload: {},
        ruleVersion: 'r',
        schemaVersion: 's',
        merkleHash: null,
        ingestedAt: t,
      },
      {
        ingestSeq: 2n,
        signalId: '22222222-2222-4222-8222-222222222222',
        eventTimestamp: t,
        threadId: 't',
        jiraId: 'NEW',
        eventType: 'SlackSignalEvent',
        payload: { text: 'x' },
        ruleVersion: 'r',
        schemaVersion: 's',
        merkleHash: null,
        ingestedAt: t,
      },
    ];
    expect(resolveJiraKeyFromEvents(ev)).toBe('NEW');
  });

  it('resolveJiraKeyFromEvents returns empty string when all jiraIds are null', () => {
    const t = new Date();
    const ev: CanonicalEvent[] = [
      {
        ingestSeq: 1n,
        signalId: '33333333-3333-4333-8333-333333333333',
        eventTimestamp: t,
        threadId: 't',
        jiraId: null,
        eventType: 'SlackSignalEvent',
        payload: { text: 'x' },
        ruleVersion: 'r',
        schemaVersion: 's',
        merkleHash: null,
        ingestedAt: t,
      },
    ];
    expect(resolveJiraKeyFromEvents(ev)).toBe('');
  });

  it('resolveJiraKeyFromEvents returns empty string for empty array', () => {
    expect(resolveJiraKeyFromEvents([])).toBe('');
  });

  it('buildDriftInboxItem renders fallback title when jiraKey is empty', () => {
    const dto = buildDriftInboxItem(baseRow(), '');
    expect(dto.title).toContain('Status');
    expect(dto.title).toContain('no linked issue');
  });

  it('fieldToDisplayName covers known field keys', () => {
    expect(fieldToDisplayName('status')).toBe('Status');
    expect(fieldToDisplayName('assignee')).toBe('Assignee');
    expect(fieldToDisplayName('due_date')).toBe('Due date');
  });
});
