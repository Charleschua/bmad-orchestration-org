import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { CanonicalEvent } from '@/lib/db/event-log/types';
import type { EventType } from '@/lib/db/event-log/types';

import type { ConfidenceResolver } from '@/lib/evaluation/confidence';
import { defaultConfidenceResolver } from '@/lib/evaluation/confidence';
import type { FieldIntentVectorResult, IntentCandidate, IntentFieldWinner } from '@/lib/evaluation/intent-reducer';
import {
  compareCandidatePrecedence,
  reduceFieldIntentVector,
} from '@/lib/evaluation/intent-reducer';

const fixturesDir = join(__dirname, 'fixtures', 'intent');

type FixtureEventRow = {
  signalId: string;
  eventTimestamp: string;
  threadId: string;
  jiraId: string | null;
  eventType: EventType | string;
  ruleVersion: string;
  payload: Record<string, unknown>;
  ingestSeq?: number | string;
};

type IntentFixtureJson = {
  ruleVersion: string;
  confidenceOverrides?: Record<string, number>;
  events: FixtureEventRow[];
  expected: FieldIntentVectorResult['vectors'];
};

function eventFromFixtureRow(row: FixtureEventRow): CanonicalEvent {
  const ingestSeq =
    typeof row.ingestSeq === 'string' ? BigInt(row.ingestSeq) : BigInt(row.ingestSeq ?? 0);

  return {
    ingestSeq,
    signalId: row.signalId,
    eventTimestamp: new Date(row.eventTimestamp),
    threadId: row.threadId,
    jiraId: row.jiraId,
    eventType: row.eventType as EventType,
    payload: row.payload,
    ruleVersion: row.ruleVersion,
    schemaVersion: 'fixture',
    merkleHash: null,
    ingestedAt: new Date(row.eventTimestamp),
  };
}

function loadFixture(name: string): IntentFixtureJson {
  const raw = readFileSync(join(fixturesDir, name), 'utf8');
  return JSON.parse(raw) as IntentFixtureJson;
}

function resolverForFixture(fixture: IntentFixtureJson): ConfidenceResolver {
  const map = fixture.confidenceOverrides ?? {};
  return (e: CanonicalEvent) => map[e.signalId] ?? defaultConfidenceResolver(e);
}

function runFixtureFile(name: string): FieldIntentVectorResult {
  const fixture = loadFixture(name);
  const events = fixture.events.map(eventFromFixtureRow);
  return reduceFieldIntentVector({
    events,
    ruleVersion: fixture.ruleVersion,
    confidence: resolverForFixture(fixture),
  });
}

describe('compareCandidatePrecedence', () => {
  const iso = '2025-08-08T08:08:08.088Z';

  const candDefaults = (): IntentCandidate => ({
    fieldKey: 'status',
    value: '',
    signalId: '00000000-0000-4000-8000-000000000099',
    eventType: 'SlackSignalEvent',
    eventTimestamp: new Date(iso),
    confidence: 0.5,
    ruleVersion: 'rv1',
  });

  function cand(partial: Partial<IntentCandidate>): IntentCandidate {
    const d = candDefaults();
    return { ...d, ...partial, fieldKey: partial.fieldKey ?? d.fieldKey };
  }

  it('prefers explicit Jira over Slack when confidence timestamps match', () => {
    const jira = cand({ eventType: 'JiraEvent', value: 'J', confidence: 0.5 });
    const slack = cand({ eventType: 'SlackSignalEvent', value: 'S', confidence: 0.9 });
    expect(compareCandidatePrecedence(jira, slack)).toBeGreaterThan(0);
    expect(compareCandidatePrecedence(slack, jira)).toBeLessThan(0);
  });

  it('after source tier resolves to Slack-vs-Slack, higher confidence dominates', () => {
    const lo = cand({ confidence: 0.6, signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    const hi = cand({ confidence: 0.91, signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    expect(compareCandidatePrecedence(hi, lo)).toBeGreaterThan(0);
  });

  it('later eventTimestamp wins when source class and confidence are equal', () => {
    const earlier = cand({
      eventTimestamp: new Date('2024-01-01T00:00:00.000Z'),
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      value: 'Earlier',
    });
    const later = cand({
      eventTimestamp: new Date('2024-06-06T06:06:06.006Z'),
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      value: 'Later',
    });
    expect(compareCandidatePrecedence(later, earlier)).toBeGreaterThan(0);
    expect(compareCandidatePrecedence(earlier, later)).toBeLessThan(0);
  });

  it('uses lexical signal_id tie-break after timestamp equality', () => {
    const t = cand({
      confidence: 0.5,
      signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      value: 'B',
      eventTimestamp: new Date(iso),
    });
    const a = cand({
      confidence: 0.5,
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      value: 'A',
      eventTimestamp: new Date(iso),
    });
    expect(compareCandidatePrecedence(t, a)).toBeGreaterThan(0);
  });
});

describe('golden intent fixtures', () => {
  it('matches jira-overrides-earlier-slack.json', () => {
    expect(runFixtureFile('jira-overrides-earlier-slack.json').vectors).toEqual(
      loadFixture('jira-overrides-earlier-slack.json').expected,
    );
  });

  it('matches slack-vs-slack-confidence.json', () => {
    expect(runFixtureFile('slack-vs-slack-confidence.json').vectors).toEqual(
      loadFixture('slack-vs-slack-confidence.json').expected,
    );
  });

  it('matches tie-break-signal-id.json', () => {
    expect(runFixtureFile('tie-break-signal-id.json').vectors).toEqual(
      loadFixture('tie-break-signal-id.json').expected,
    );
  });

  it('matches slack-imperative-flips-tie.json', () => {
    expect(runFixtureFile('slack-imperative-flips-tie.json').vectors).toEqual(
      loadFixture('slack-imperative-flips-tie.json').expected,
    );
  });
});

describe('reduceFieldIntentVector edge behaviours', () => {
  function slackEvt(overrides: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId'>): CanonicalEvent {
    const eventTimestamp =
      overrides.eventTimestamp instanceof Date
        ? overrides.eventTimestamp
        : new Date('2024-07-07T07:07:07.077Z');

    const base: CanonicalEvent = {
      ingestSeq: BigInt(0),
      signalId: overrides.signalId,
      eventTimestamp,
      threadId: 'thread:x',
      jiraId: null,
      eventType: 'SlackSignalEvent',
      payload: { text: 'status: Lone' },
      ruleVersion: 'rv1',
      schemaVersion: 'fixture-inline',
      merkleHash: null,
      ingestedAt: eventTimestamp,
    };
    return { ...base, ...overrides };
  }

  it('ignores ingest_seq ordering (sort is evaluation order)', () => {
    const iso = new Date('2024-07-07T07:07:07.077Z');
    const a = slackEvt({
      signalId: '80000008-8888-4888-a888-800000088888',
      ingestSeq: BigInt(9999),
      eventTimestamp: iso,
      payload: { text: 'status: First Timestamp' },
    });
    const b = slackEvt({
      signalId: '29999929-2929-4292-a929-299999992929',
      ingestSeq: BigInt(3),
      eventTimestamp: iso,
      payload: { text: 'status: Second Timestamp' },
    });
    const shuffledOrder = reduceFieldIntentVector({
      events: [b, a],
      ruleVersion: 'rv1',
      confidence: defaultConfidenceResolver,
    });
    const naturalOrder = reduceFieldIntentVector({
      events: [a, b],
      ruleVersion: 'rv1',
      confidence: defaultConfidenceResolver,
    });
    expect(shuffledOrder.vectors.status?.value).toEqual(naturalOrder.vectors.status?.value);
    expect(shuffledOrder.vectors.status?.winningSignalId).toEqual(
      naturalOrder.vectors.status?.winningSignalId,
    );
  });

  it('drops speculative Slack candidates when resolver < 0.5', () => {
    const good = slackEvt({
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      eventTimestamp: new Date('2024-06-06T06:06:06.066Z'),
      payload: { text: 'status: Should Win By Default Confidence' },
    });
    const bad = slackEvt({
      signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      eventTimestamp: new Date('2024-06-06T06:06:06.066Z'),
      payload: { text: 'status: Speculative Garbage' },
    });
    const res = reduceFieldIntentVector({
      events: [bad, good],
      ruleVersion: 'rv1',
      confidence: (e) => {
        if (e.signalId === bad.signalId) return 0.49;
        return 0.5;
      },
    });
    expect(res.vectors.status?.value).toBe('Should Win By Default Confidence');
  });

  it('cross-field isolation: perturbing unrelated field proposals does not change other winners', () => {
    const base = loadFixture('cross-field-independence.json');
    const baseEvents = base.events.map(eventFromFixtureRow);
    const mutated = [...baseEvents];
    const slackIdx = mutated.findIndex((e) => e.signalId === 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01');
    expect(slackIdx).toBeGreaterThanOrEqual(0);
    mutated[slackIdx] = {
      ...mutated[slackIdx],
      payload: {
        ...(mutated[slackIdx]?.payload ?? {}),
        text: `${String(mutated[slackIdx]?.payload.text ?? '')}\nassignee: extra-noise-bot`,
      },
    };
    const before = reduceFieldIntentVector({
      events: baseEvents,
      ruleVersion: base.ruleVersion,
      confidence: defaultConfidenceResolver,
    });
    const after = reduceFieldIntentVector({
      events: mutated,
      ruleVersion: base.ruleVersion,
      confidence: defaultConfidenceResolver,
    });
    expect(before.vectors.assignee).toEqual(after.vectors.assignee);
    expect(before.vectors.due_date).toEqual(after.vectors.due_date);
    expect(after.vectors.assignee?.value).toBe(base.expected.assignee?.value);
    expect(after.vectors.status?.winningSignalId).toBe(before.vectors.status?.winningSignalId);
  });

  it('SignalAnchorLinkEvent rows are benign (ignored for intents)', () => {
    const slack = slackEvt({
      signalId: '10000005-0505-4505-a505-100000055050',
      eventTimestamp: new Date('2023-07-07T07:07:07.077Z'),
      payload: { text: 'assignee: only-field' },
    });
    const link: CanonicalEvent = {
      ...slack,
      signalId: '20000006-0606-4606-a606-200000066060',
      eventType: 'SignalAnchorLinkEvent',
      payload: { targetSignalId: slack.signalId, jiraId: 'LX-88' },
    };
    const out = reduceFieldIntentVector({
      events: [slack, link],
      ruleVersion: 'rv1',
      confidence: defaultConfidenceResolver,
    });
    expect(out.vectors.assignee?.value).toBe('only-field');
  });

  it('filters to rule_version while preserving evaluation comparator order inside scope', () => {
    const eA = slackEvt({
      signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      eventTimestamp: new Date('2025-07-07T07:07:07.088Z'),
      ruleVersion: 'rv-old',
      payload: { text: 'status: Old Rule' },
    });
    const eB = slackEvt({
      signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      eventTimestamp: new Date('2024-06-06T06:06:06.088Z'),
      ruleVersion: 'rv-new',
      payload: { text: 'status: New Rule Wins' },
    });
    expect(
      reduceFieldIntentVector({
        events: [eA, eB],
        ruleVersion: 'rv-new',
        confidence: defaultConfidenceResolver,
      }).vectors.status?.value,
    ).toBe('New Rule Wins');
  });
});
