/**
 * NFR1 / FR13 — same ordered applicable events + rule_version ⇒ identical derived outputs
 * (forensic parity harness for Story 3.4).
 */
import type { CanonicalEvent } from '@/lib/db/event-log/types';

import {
  evaluateForensicSnapshot,
  listEvaluableEventsInOrder,
} from '@/lib/evaluation/live-vs-replay';

const RULE = 'rv1';
const HUGE_INACTIVITY = 999999999;

function baseEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp' | 'threadId'>,
  eventType: CanonicalEvent['eventType'],
  payload: Record<string, unknown>,
  jiraId: string | null,
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    jiraId,
    eventType,
    payload,
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
  };
}

function slack(
  partial: Partial<CanonicalEvent> &
    Pick<CanonicalEvent, 'signalId' | 'eventTimestamp' | 'threadId' | 'jiraId'>,
  text: string,
): CanonicalEvent {
  return baseEvt(partial, 'SlackSignalEvent', { text }, partial.jiraId);
}

function jiraEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp' | 'threadId'>,
  fields: Record<string, unknown>,
): CanonicalEvent {
  return baseEvt(partial, 'JiraEvent', { fields }, partial.jiraId ?? 'WEVE-1');
}

function anchorLink(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp' | 'threadId'>,
  targetSignalId: string,
  jiraId: string,
): CanonicalEvent {
  return baseEvt(partial, 'SignalAnchorLinkEvent', { targetSignalId }, jiraId);
}

function overrideEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp' | 'threadId'>,
  payload: Record<string, unknown> = {},
): CanonicalEvent {
  return baseEvt(partial, 'OverrideEvent', payload, partial.jiraId ?? 'WEVE-1');
}

describe('replay parity & live streaming simulation', () => {
  it('each prefix of the evaluable stream matches replay snapshot (streaming ≡ batch on prefix)', () => {
    const t0 = new Date('2024-06-01T10:00:00.000Z');
    const raw: CanonicalEvent[] = [
      jiraEvt(
        {
          signalId: '11111111-1111-4111-8111-111111111111',
          eventTimestamp: t0,
          threadId: 'thread:a',
          jiraId: 'WEVE-1',
        },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
          threadId: 'thread:a',
          jiraId: 'WEVE-1',
        },
        'status: In Progress',
      ),
      overrideEvt({
        signalId: '33333333-3333-4333-8333-333333333333',
        eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
        threadId: 'thread:a',
        jiraId: 'WEVE-1',
      }),
      jiraEvt(
        {
          signalId: '44444444-4444-4444-8444-444444444444',
          eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
          threadId: 'thread:a',
          jiraId: 'WEVE-1',
        },
        { status: { name: 'In Progress' } },
      ),
    ];

    const fullEvaluable = listEvaluableEventsInOrder(raw);
    expect(fullEvaluable.length).toBeGreaterThan(0);

    for (let k = 0; k <= fullEvaluable.length; k++) {
      const prefix = fullEvaluable.slice(0, k);
      const a = evaluateForensicSnapshot({
        events: prefix,
        ruleVersion: RULE,
        inactivityMs: HUGE_INACTIVITY,
        evaluationMode: 'replay',
      });
      const b = evaluateForensicSnapshot({
        events: prefix,
        ruleVersion: RULE,
        inactivityMs: HUGE_INACTIVITY,
        evaluationMode: 'live',
      });
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }

    const fullReplay = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'replay',
    });
    const lastPrefix = evaluateForensicSnapshot({
      events: fullEvaluable,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'replay',
    });
    expect(JSON.stringify(fullReplay)).toBe(JSON.stringify(lastPrefix));
  });

  it('replay ignores watermark options (symmetry API, FR13)', () => {
    const t0 = new Date('2024-01-10T12:00:00.000Z');
    const raw: CanonicalEvent[] = [
      jiraEvt(
        {
          signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          eventTimestamp: t0,
          threadId: 'thread:w',
          jiraId: 'WEVE-2',
        },
        { status: { name: 'A' } },
      ),
      slack(
        {
          signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          eventTimestamp: new Date('2024-01-10T13:00:00.000Z'),
          threadId: 'thread:w',
          jiraId: 'WEVE-2',
        },
        'status: B',
      ),
    ];

    const baseline = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'replay',
    });

    const withIgnoredWatermark = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'replay',
      watermark: { watermarkMs: 99999, asOfTimestampMs: new Date('2020-01-01').getTime() },
    });

    expect(JSON.stringify(withIgnoredWatermark)).toBe(JSON.stringify(baseline));
  });

  it('live watermark hides late rows until asOf catches up; replay stays unchanged', () => {
    const tJira = new Date('2024-03-01T10:00:00.000Z');
    const tSlack = new Date('2024-03-01T11:00:00.000Z');
    const tOverride = new Date('2024-03-01T12:00:00.000Z');
    const tReconcileJira = new Date('2024-03-01T15:00:00.000Z');
    const raw: CanonicalEvent[] = [
      jiraEvt(
        {
          signalId: '11111111-1111-4111-8111-111111111111',
          eventTimestamp: tJira,
          threadId: 'thread:wm',
          jiraId: 'WEVE-3',
        },
        { assignee: { accountId: 'x' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: tSlack,
          threadId: 'thread:wm',
          jiraId: 'WEVE-3',
        },
        'status: In Progress',
      ),
      overrideEvt({
        signalId: '33333333-3333-4333-8333-333333333333',
        eventTimestamp: tOverride,
        threadId: 'thread:wm',
        jiraId: 'WEVE-3',
      }),
      jiraEvt(
        {
          signalId: '44444444-4444-4444-8444-444444444444',
          eventTimestamp: tReconcileJira,
          threadId: 'thread:wm',
          jiraId: 'WEVE-3',
        },
        { status: { name: 'In Progress' } },
      ),
    ];

    const replayFull = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'replay',
    });

    const replayWithWatermarkProp = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'replay',
      watermark: { watermarkMs: 60 * 60 * 1000, asOfTimestampMs: tReconcileJira.getTime() },
    });
    expect(JSON.stringify(replayFull)).toBe(JSON.stringify(replayWithWatermarkProp));

    // Cutoff = 11:00Z → only Jira+Slack rows (10:00, 11:00); override + reconcile Jira still “in flight”.
    const wmMs = 90 * 60 * 1000;
    const earlyAsOf = new Date('2024-03-01T12:30:00.000Z').getTime();
    expect(earlyAsOf - wmMs).toBe(new Date('2024-03-01T11:00:00.000Z').getTime());

    const liveEarly = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'live',
      watermark: { watermarkMs: wmMs, asOfTimestampMs: earlyAsOf },
    });
    const lateAsOf = tReconcileJira.getTime() + wmMs + 1;
    const liveLate = evaluateForensicSnapshot({
      events: raw,
      ruleVersion: RULE,
      inactivityMs: HUGE_INACTIVITY,
      evaluationMode: 'live',
      watermark: { watermarkMs: wmMs, asOfTimestampMs: lateAsOf },
    });

    expect(liveEarly.projection.transitions.length).toBeLessThan(replayFull.projection.transitions.length);
    expect(JSON.stringify(liveLate)).toBe(JSON.stringify(replayFull));
  });

  it('multi-thread + quarantine release: live ≡ replay at every prefix checkpoint', () => {
    const quarantineSlackId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const linkId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const tBase = new Date('2024-07-01T08:00:00.000Z');

    const raw: CanonicalEvent[] = [
      slack(
        {
          signalId: quarantineSlackId,
          eventTimestamp: tBase,
          threadId: 'slack:T9:C9:1',
          jiraId: null,
        },
        'status: Alpha',
      ),
      anchorLink(
        {
          signalId: linkId,
          eventTimestamp: new Date('2024-07-01T08:30:00.000Z'),
          threadId: 'slack:T9:C9:1',
          jiraId: 'WEVE-9',
        },
        quarantineSlackId,
        'WEVE-9',
      ),
      jiraEvt(
        {
          signalId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          eventTimestamp: new Date('2024-07-01T09:00:00.000Z'),
          threadId: 'thread:main',
          jiraId: 'WEVE-1',
        },
        { assignee: { accountId: 'u9' } },
      ),
      slack(
        {
          signalId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          eventTimestamp: new Date('2024-07-01T10:00:00.000Z'),
          threadId: 'thread:main',
          jiraId: 'WEVE-1',
        },
        'status: Beta',
      ),
    ];

    const evaluable = listEvaluableEventsInOrder(raw);
    // quarantine-released Slack event must appear in the evaluable stream
    expect(evaluable.map((e) => e.signalId)).toContain(quarantineSlackId);

    // NFR1 / FR13: live ≡ replay on every prefix of the quarantine+anchor-link stream
    for (let k = 0; k <= evaluable.length; k++) {
      const prefix = evaluable.slice(0, k);
      const replay = evaluateForensicSnapshot({
        events: prefix,
        ruleVersion: RULE,
        inactivityMs: HUGE_INACTIVITY,
        evaluationMode: 'replay',
      });
      const live = evaluateForensicSnapshot({
        events: prefix,
        ruleVersion: RULE,
        inactivityMs: HUGE_INACTIVITY,
        evaluationMode: 'live',
      });
      expect(JSON.stringify(live)).toBe(JSON.stringify(replay));
    }
  });

  it('ManualVerifyEvent with field replaces OverrideEvent without parity drift (Story 4.2)', () => {
    const t0 = new Date('2024-06-01T10:00:00.000Z');
    const head: CanonicalEvent[] = [
      jiraEvt(
        {
          signalId: '11111111-1111-4111-8111-111111111111',
          eventTimestamp: t0,
          threadId: 'thread:manual',
          jiraId: 'WEVE-1',
        },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
          threadId: 'thread:manual',
          jiraId: 'WEVE-1',
        },
        'status: In Progress',
      ),
    ];
    const tail: CanonicalEvent[] = [
      jiraEvt(
        {
          signalId: '44444444-4444-4444-8444-444444444444',
          eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
          threadId: 'thread:manual',
          jiraId: 'WEVE-1',
        },
        { status: { name: 'In Progress' } },
      ),
    ];
    const withOverride: CanonicalEvent[] = [
      ...head,
      overrideEvt(
        {
          signalId: '33333333-3333-4333-8333-333333333333',
          eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
          threadId: 'thread:manual',
          jiraId: 'WEVE-1',
        },
        { field: 'status' },
      ),
      ...tail,
    ];
    const withManual: CanonicalEvent[] = [
      ...head,
      baseEvt(
        {
          signalId: '33333333-3333-4333-8333-333333333333',
          eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
          threadId: 'thread:manual',
          jiraId: 'WEVE-1',
        },
        'ManualVerifyEvent',
        { field: 'status', epochId: 'thread:manual::status::0', actor: { id: 'op' } },
        'WEVE-1',
      ),
      ...tail,
    ];

    const fullA = listEvaluableEventsInOrder(withOverride);
    const fullB = listEvaluableEventsInOrder(withManual);
    expect(fullA.length).toBe(fullB.length);
    for (let k = 0; k <= fullA.length; k++) {
      const sa = evaluateForensicSnapshot({
        events: fullA.slice(0, k),
        ruleVersion: RULE,
        inactivityMs: HUGE_INACTIVITY,
        evaluationMode: 'replay',
      });
      const sb = evaluateForensicSnapshot({
        events: fullB.slice(0, k),
        ruleVersion: RULE,
        inactivityMs: HUGE_INACTIVITY,
        evaluationMode: 'replay',
      });
      expect(JSON.stringify(sa)).toBe(JSON.stringify(sb));
    }
  });
});
