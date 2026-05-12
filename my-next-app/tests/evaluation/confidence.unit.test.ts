import type { CanonicalEvent } from '@/lib/db/event-log/types';

import {
  CONFIDENCE_BASE,
  defaultConfidenceResolver,
  normalizeTextForConfidence,
} from '@/lib/evaluation/confidence';

function slackEvent(partial: Partial<CanonicalEvent> & { payload: Record<string, unknown> }): CanonicalEvent {
  const eventTimestamp =
    partial.eventTimestamp instanceof Date ? partial.eventTimestamp : new Date('2024-01-01T00:00:00.000Z');
  return {
    ingestSeq: BigInt(0),
    signalId: partial.signalId ?? '00000000-0000-4000-8000-000000000001',
    eventTimestamp,
    threadId: partial.threadId ?? 't',
    jiraId: partial.jiraId ?? null,
    eventType: 'SlackSignalEvent',
    payload: partial.payload,
    ruleVersion: partial.ruleVersion ?? 'rv1',
    schemaVersion: 'test',
    merkleHash: null,
    ingestedAt: eventTimestamp,
  };
}

describe('defaultConfidenceResolver (Story 3.2)', () => {
  describe('PRD §6 combinations', () => {
    it('baseline Slack text with no features → 0.5', () => {
      const e = slackEvent({
        payload: { text: 'status: hello world' },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.5);
    });

    it('imperative only → 0.7', () => {
      const e = slackEvent({
        payload: { text: 'please set the status' },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.7);
    });

    it('thread-reply + anchored only → 0.7', () => {
      const e = slackEvent({
        jiraId: 'WEVE-1',
        payload: {
          text: 'follow-up in thread',
          ts: '123.000',
          threadTs: '100.000',
        },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.7);
    });

    it('imperative + thread-reply → 0.9', () => {
      const e = slackEvent({
        jiraId: 'WEVE-1',
        payload: {
          text: 'done — closing',
          ts: '123.000',
          threadTs: '100.000',
        },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.9);
    });

    it('speculative only → 0.2', () => {
      const e = slackEvent({
        payload: { text: 'maybe we should wait' },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.2);
    });

    it('imperative + speculative → 0.4', () => {
      const e = slackEvent({
        payload: { text: 'I think we should approve anyway' },
      });
      expect(defaultConfidenceResolver(e)).toBeCloseTo(0.4, 10);
    });

    it('triple feature imperative + thread + speculative → 0.6', () => {
      const e = slackEvent({
        jiraId: 'WEVE-1',
        payload: {
          text: 'maybe done in thread',
          ts: '2.0',
          threadTs: '1.0',
        },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.6);
    });

    it('speculative patterns count at most once (maybe + i think)', () => {
      const e = slackEvent({
        payload: { text: 'maybe i think we wait' },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.2);
    });

    it('maximum with current v1 table is < 1 (room for clamp)', () => {
      const e = slackEvent({
        jiraId: 'WEVE-9',
        payload: {
          text: 'done',
          ts: '9.0',
          threadTs: '8.0',
        },
      });
      expect(defaultConfidenceResolver(e)).toBe(0.9);
    });
  });

  it('determinism: same event 100× yields identical score', () => {
    const e = slackEvent({
      payload: { text: 'Please approve the Change', ts: '1', threadTs: '0' },
      jiraId: 'X-1',
    });
    const first = defaultConfidenceResolver(e);
    for (let i = 0; i < 100; i += 1) {
      const clone: CanonicalEvent = { ...e, payload: { ...e.payload } };
      expect(defaultConfidenceResolver(clone)).toBe(first);
    }
  });

  it('JiraEvent returns 0.5 regardless of JSON noise', () => {
    const e: CanonicalEvent = {
      ingestSeq: BigInt(1),
      signalId: '22222222-2222-4222-8222-222222222222',
      eventTimestamp: new Date('2024-06-01T00:00:00.000Z'),
      threadId: 'jira:thread',
      jiraId: 'FX-1',
      eventType: 'JiraEvent',
      payload: {
        fields: {
          summary: 'please approve and set done maybe',
          description: 'i think we should',
        },
      },
      ruleVersion: 'rv1',
      schemaVersion: '1',
      merkleHash: null,
      ingestedAt: new Date('2024-06-01T00:00:00.000Z'),
    };
    expect(defaultConfidenceResolver(e)).toBe(CONFIDENCE_BASE);
  });

  it('SignalAnchorLinkEvent returns BASE only', () => {
    const e: CanonicalEvent = {
      ingestSeq: BigInt(0),
      signalId: '33333333-3333-4333-8333-333333333333',
      eventTimestamp: new Date('2024-01-02T00:00:00.000Z'),
      threadId: 't',
      jiraId: 'J-1',
      eventType: 'SignalAnchorLinkEvent',
      payload: { targetSignalId: '11111111-1111-4111-8111-111111111111', jiraId: 'J-1', text: 'done' },
      ruleVersion: 'rv1',
      schemaVersion: '1',
      merkleHash: null,
      ingestedAt: new Date('2024-01-02T00:00:00.000Z'),
    };
    expect(defaultConfidenceResolver(e)).toBe(CONFIDENCE_BASE);
  });
});

describe('normalizeTextForConfidence', () => {
  it('lowercases ASCII with fixed en-US locale', () => {
    expect(normalizeTextForConfidence('DONE')).toBe('done');
    expect(normalizeTextForConfidence(' Approve ')).toBe(' approve ');
  });
});
