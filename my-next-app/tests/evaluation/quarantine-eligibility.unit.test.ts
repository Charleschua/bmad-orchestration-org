import type { CanonicalEvent } from '@/lib/db/event-log/types';
import {
  compareEventsForEvaluationOrder,
  filterEvaluableEvents,
  isSlackQuarantinedPendingLink,
  slackNeedsQuarantineRelease,
  sortEventsForEvaluation,
} from '@/lib/evaluation/quarantine-eligibility';

function ts(iso: string): Date {
  return new Date(iso);
}

function slack(partial: Partial<CanonicalEvent> & { signalId: string }): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    eventTimestamp: ts('2024-01-02T00:00:00.000Z'),
    threadId: 'slack:T:C:1',
    jiraId: null,
    eventType: 'SlackSignalEvent',
    payload: {
      quarantine: { state: 'active', reason: 'no_jira_anchor' },
    },
    ruleVersion: 'weve-ingest-1',
    schemaVersion: '1',
    merkleHash: null,
    ingestedAt: ts('2024-01-02T00:00:00.000Z'),
    ...partial,
  };
}

function link(targetSignalId: string, signalId: string, t: string): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    signalId,
    eventTimestamp: ts(t),
    threadId: 'slack:T:C:1',
    jiraId: 'WEVE-1',
    eventType: 'SignalAnchorLinkEvent',
    payload: { targetSignalId, jiraId: 'WEVE-1' },
    ruleVersion: 'weve-ingest-1',
    schemaVersion: '1',
    merkleHash: null,
    ingestedAt: ts(t),
  };
}

describe('quarantine-eligibility', () => {
  it('isSlackQuarantinedPendingLink matches legacy slackNeedsQuarantineRelease for Slack null jira anchor', () => {
    const e = slack({
      signalId: '00000000-0000-4000-8000-000000000002',
      payload: {},
    });
    expect(isSlackQuarantinedPendingLink(e)).toBe(true);
    expect(slackNeedsQuarantineRelease(e)).toBe(true);
  });

  it('slackNeedsQuarantineRelease is false when jira_id present', () => {
    const e = slack({
      signalId: '00000000-0000-4000-8000-000000000001',
      jiraId: 'WEVE-9',
      payload: { anchor: {} },
    });
    expect(slackNeedsQuarantineRelease(e)).toBe(false);
  });

  it('slackNeedsQuarantineRelease is true for SlackSignalEvent with null jira_id and absent quarantine field (FR5 legacy rows)', () => {
    const e = slack({
      signalId: '00000000-0000-4000-8000-000000000002',
      payload: {},
    });
    expect(slackNeedsQuarantineRelease(e)).toBe(true);
    expect(filterEvaluableEvents([e])).toEqual([]);
  });

  it('includes quarantined slack once a SignalAnchorLinkEvent exists in the same thread stream', () => {
    const s = slack({ signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const l = link(s.signalId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2024-01-02T00:00:01.000Z');
    const ordered = [s, l];
    expect(filterEvaluableEvents(ordered)).toEqual([s, l]);
  });

  it('excludes quarantined slack when no link targets that signal', () => {
    const s = slack({ signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    expect(filterEvaluableEvents([s])).toEqual([]);
  });

  it('keeps Jira and other event types alongside excluded slack', () => {
    const s = slack({ signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const jira: CanonicalEvent = {
      ingestSeq: BigInt(2),
      signalId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      eventTimestamp: ts('2024-01-02T00:00:02.000Z'),
      threadId: 'slack:T:C:1',
      jiraId: 'WEVE-2',
      eventType: 'JiraEvent',
      payload: { x: 1 },
      ruleVersion: 'weve-ingest-1',
      schemaVersion: '1',
      merkleHash: null,
      ingestedAt: ts('2024-01-02T00:00:02.000Z'),
    };
    expect(filterEvaluableEvents([s, jira])).toEqual([jira]);
  });

  it('still includes quarantined slack when link row appears before slack in the passed array (release set is global)', () => {
    const s = slack({ signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const l = link(s.signalId, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '2024-01-02T00:00:01.000Z');
    const ordered = [l, s];
    const out = filterEvaluableEvents(ordered);
    expect(out).toHaveLength(2);
  });

  it('sort helper orders by event_timestamp then signal_id', () => {
    const a = slack({
      signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      eventTimestamp: ts('2024-01-01T00:00:00.000Z'),
    });
    const b = slack({
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      eventTimestamp: ts('2024-01-01T00:00:00.000Z'),
    });
    expect(compareEventsForEvaluationOrder(a, b)).toBeGreaterThan(0);
  });

  it('sortEventsForEvaluation matches comparator ordering', () => {
    const b = slack({
      signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      eventTimestamp: ts('2024-01-01T00:00:00.000Z'),
    });
    const a = slack({
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      eventTimestamp: ts('2024-01-01T00:00:00.000Z'),
    });
    const sorted = sortEventsForEvaluation([b, a]);
    expect(sorted.map((e) => e.signalId)).toEqual([
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ]);
  });
});
