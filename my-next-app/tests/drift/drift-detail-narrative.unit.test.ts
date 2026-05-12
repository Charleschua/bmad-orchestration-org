import type { CanonicalEvent } from '@/lib/db/event-log/types';
import type { DriftEpochProjectionRow } from '@/lib/evaluation/epoch-types';

import { buildNarrativeSections, signalStrengthLabel } from '@/lib/drift/drift-detail-narrative';

const RULEV = 'rv-test';

function slackEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  text: string,
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    ruleVersion: RULEV,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
    eventType: 'SlackSignalEvent',
    payload: { text },
  };
}

function jiraEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  fields: Record<string, unknown>,
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    ruleVersion: RULEV,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
    eventType: 'JiraEvent',
    payload: { fields },
  };
}

describe('signalStrengthLabel', () => {
  it('uses 0.8 threshold', () => {
    expect(signalStrengthLabel(0.799999)).toBe('Weak signal');
    expect(signalStrengthLabel(0.8)).toBe('Strong signal');
  });
});

describe('buildNarrativeSections', () => {
  it('orders sections What happened → Slack → Jira → Why', () => {
    const t0 = new Date('2024-06-01T10:00:00.000Z');
    const t1 = new Date('2024-06-01T11:00:00.000Z');
    const ev: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: t0 },
        { assignee: { accountId: 'u1' } },
      ),
      slackEvt(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: t1,
        },
        'status: Done',
      ),
    ];
    const row: DriftEpochProjectionRow = {
      epochId: 'thread:e1::status::0',
      threadId: 'thread:e1',
      field: 'status',
      epochIndex: 0,
      status: 'Active',
      openedAtMs: t1.getTime(),
      lastTransitionAtMs: t1.getTime(),
      epochConfidence: 0.85,
      intentValue: 'Done',
      jiraValue: 'Open',
    };
    const sections = buildNarrativeSections(row, 'WEVE-1', ev);
    expect(sections.map((s) => s.id)).toEqual(['what_happened', 'slack', 'jira', 'why_flagged']);
    expect(sections[0]!.heading).toBe('What happened');
    expect(sections[0]!.body).toContain('Done');
    expect(sections[0]!.body).toContain('Open');
    expect(sections[1]!.body).toContain('Slack');
    expect(sections[2]!.body).toMatch(/Jira/i);
    expect(sections[3]!.body).toMatch(/WEVE/i);
  });

  it('uses weak copy when intent and jira both empty strings', () => {
    const row: DriftEpochProjectionRow = {
      epochId: 'x::status::0',
      threadId: 'x',
      field: 'status',
      epochIndex: 0,
      status: 'Active',
      openedAtMs: 1,
      lastTransitionAtMs: 2,
      epochConfidence: 0.5,
      intentValue: '',
      jiraValue: null,
    };
    const sections = buildNarrativeSections(row, '', []);
    expect(sections[0]!.body).toContain('out of sync');
  });
});
