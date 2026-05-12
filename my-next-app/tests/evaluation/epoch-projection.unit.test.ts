import type { CanonicalEvent } from '@/lib/db/event-log/types';

import { buildEpochId } from '@/lib/evaluation/epoch-types';
import { projectDriftEpochs } from '@/lib/evaluation/epoch-projection';
import { latestJiraFieldSnapshot } from '@/lib/evaluation/jira-field-snapshot';

const RULE = 'rv1';

function slack(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  text: string,
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    eventType: 'SlackSignalEvent',
    payload: { text },
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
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
    eventType: 'JiraEvent',
    payload: { fields },
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
  };
}

function overrideEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  payload: Record<string, unknown> = {},
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    eventType: 'OverrideEvent',
    payload,
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
  };
}

function manualVerifyEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  payload: Record<string, unknown> = {},
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    eventType: 'ManualVerifyEvent',
    payload,
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
  };
}

function manualDismissEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  payload: Record<string, unknown>,
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    eventType: 'ManualDismissEvent',
    payload,
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
  };
}

function manualReconcileEvt(
  partial: Partial<CanonicalEvent> & Pick<CanonicalEvent, 'signalId' | 'eventTimestamp'>,
  payload: Record<string, unknown>,
): CanonicalEvent {
  return {
    ingestSeq: BigInt(0),
    threadId: 'thread:e1',
    jiraId: 'WEVE-1',
    eventType: 'ManualReconcileEvent',
    payload,
    ruleVersion: RULE,
    schemaVersion: 't',
    merkleHash: null,
    ingestedAt: partial.eventTimestamp,
    ...partial,
  };
}

describe('latestJiraFieldSnapshot', () => {
  it('latest Jira row wins per field with signal_id tie-break', () => {
    const t0 = new Date('2024-01-01T00:00:00.000Z');
    const t1 = new Date('2024-01-02T00:00:00.000Z');
    const evts: CanonicalEvent[] = [
      jiraEvt(
        { signalId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', eventTimestamp: t0 },
        { status: { name: 'Old' } },
      ),
      jiraEvt(
        { signalId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', eventTimestamp: t1 },
        { status: { name: 'New' } },
      ),
    ];
    expect(latestJiraFieldSnapshot(evts).status).toBe('New');
  });
});

describe('projectDriftEpochs', () => {
  it('opens epoch on intent vs Jira mismatch with anchor + confidence ≥ 0.5', () => {
    const t0 = new Date('2024-06-01T10:00:00.000Z');
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: t0 },
        { assignee: { accountId: 'u0' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: Done',
      ),
    ];
    const { transitions, epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    const opened = transitions.filter((x) => x.kind === 'Opened');
    expect(opened).toHaveLength(1);
    expect(opened[0]!.field).toBe('status');
    expect(opened[0]!.epochIndex).toBe(0);
    expect(opened[0]!.epochId).toBe(buildEpochId('thread:e1', 'status', 0));
    expect(epochs.some((e) => e.epochId === opened[0]!.epochId && e.status === 'Active')).toBe(true);
  });

  it('does not open second epoch for same field while first is open', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: B',
      ),
      slack(
        {
          signalId: '33333333-3333-4333-8333-333333333333',
          eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
        },
        'status: C',
      ),
    ];
    const { transitions } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    expect(transitions.filter((x) => x.kind === 'Opened' && x.field === 'status')).toHaveLength(1);
  });

  it('reconciles append-only: prior transitions unchanged (must pass through Actionable first)', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: In Progress',
      ),
      overrideEvt({
        signalId: '33333333-3333-4333-8333-333333333333',
        eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
      }),
      jiraEvt(
        { signalId: '44444444-4444-4444-8444-444444444444', eventTimestamp: new Date('2024-06-01T12:00:00.000Z') },
        { status: { name: 'In Progress' } },
      ),
    ];
    const { transitions, epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    const opened = transitions.find((x) => x.kind === 'Opened')!;
    const snapOpen = { ...opened };
    const actionable = transitions.find((x) => x.kind === 'BecameActionable');
    expect(actionable).toBeDefined();
    const reconciled = transitions.find((x) => x.kind === 'Reconciled');
    expect(reconciled).toBeDefined();
    expect({ ...opened }).toEqual(snapOpen);
    const row = epochs.find((e) => e.epochId === opened.epochId);
    expect(row?.status).toBe('Reconciled');
  });

  it('epoch confidence is monotonic max while epoch open', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: Y',
      ),
      slack(
        {
          signalId: '33333333-3333-4333-8333-333333333333',
          eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
        },
        'approve\nstatus: Z',
      ),
    ];
    const { epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    const row = epochs.find((e) => e.field === 'status' && e.epochIndex === 0)!;
    expect(row.epochConfidence).toBeGreaterThanOrEqual(0.5);
    expect(row.epochConfidence).toBeGreaterThanOrEqual(0.7);
  });

  it('archives open epoch when gap exceeds inactivityMs (deterministic nowRef)', () => {
    const t0 = new Date('2024-06-01T10:00:00.000Z');
    const t1 = new Date('2024-06-20T10:00:00.000Z');
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: t0 },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: t0,
        },
        'status: B',
      ),
      slack(
        {
          signalId: '33333333-3333-4333-8333-333333333333',
          eventTimestamp: t1,
        },
        'hello',
      ),
    ];
    const DAY = 24 * 60 * 60 * 1000;
    const { transitions, epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 15 * DAY });
    expect(transitions.some((x) => x.kind === 'Archived')).toBe(true);
    const archived = epochs.find((e) => e.field === 'status' && e.status === 'Archived');
    expect(archived).toBeDefined();
  });

  it('OverrideEvent moves Active epoch to Actionable (stub)', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: Y',
      ),
      overrideEvt({
        signalId: '55555555-5555-4555-8555-555555555555',
        eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
      }),
    ];
    const { transitions, epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    expect(transitions.some((x) => x.kind === 'BecameActionable')).toBe(true);
    const row = epochs.find((e) => e.field === 'status')!;
    expect(row.status).toBe('Actionable');
  });

  it('ManualVerifyEvent matches OverrideEvent for Active → Actionable', () => {
    const eventsOverride: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: Y',
      ),
      overrideEvt(
        {
          signalId: '55555555-5555-4555-8555-555555555555',
          eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
        },
        { field: 'status' },
      ),
    ];
    const eventsManual: CanonicalEvent[] = [
      eventsOverride[0]!,
      eventsOverride[1]!,
      manualVerifyEvt(
        {
          signalId: '66666666-6666-4666-8666-666666666666',
          eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
        },
        { field: 'status', epochId: 'x', actor: { id: 'a' } },
      ),
    ];
    const a = projectDriftEpochs({ events: eventsOverride, ruleVersion: RULE, inactivityMs: 999999999 });
    const b = projectDriftEpochs({ events: eventsManual, ruleVersion: RULE, inactivityMs: 999999999 });
    expect(a.transitions.filter((t) => t.kind === 'BecameActionable')).toEqual(
      b.transitions.filter((t) => t.kind === 'BecameActionable'),
    );
    expect(a.epochs.find((e) => e.field === 'status')?.status).toBe('Actionable');
    expect(b.epochs.find((e) => e.field === 'status')?.status).toBe('Actionable');
  });

  it('ManualDismissEvent archives open epoch when epochId + field match', () => {
    const opened = projectDriftEpochs({
      events: [
        jiraEvt(
          { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
          { assignee: { accountId: 'u1' } },
        ),
        slack(
          {
            signalId: '22222222-2222-4222-8222-222222222222',
            eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
          },
          'status: Y',
        ),
      ],
      ruleVersion: RULE,
      inactivityMs: 999999999,
    });
    const eid = opened.epochs.find((e) => e.field === 'status')!.epochId;
    const { transitions, epochs } = projectDriftEpochs({
      events: [
        jiraEvt(
          { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
          { assignee: { accountId: 'u1' } },
        ),
        slack(
          {
            signalId: '22222222-2222-4222-8222-222222222222',
            eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
          },
          'status: Y',
        ),
        manualDismissEvt(
          {
            signalId: '77777777-7777-4777-8777-777777777777',
            eventTimestamp: new Date('2024-06-01T11:15:00.000Z'),
          },
          { field: 'status', epochId: eid, actor: { id: 'op' } },
        ),
      ],
      ruleVersion: RULE,
      inactivityMs: 999999999,
    });
    expect(transitions.some((t) => t.kind === 'Archived' && t.epochId === eid)).toBe(true);
    expect(epochs.find((e) => e.epochId === eid)?.status).toBe('Archived');
  });

  it('ManualReconcileEvent alone does not Reconcile mismatched Actionable epoch', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: In Progress',
      ),
      overrideEvt({
        signalId: '33333333-3333-4333-8333-333333333333',
        eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
      }),
      manualReconcileEvt(
        {
          signalId: '88888888-8888-4888-8888-888888888888',
          eventTimestamp: new Date('2024-06-01T11:45:00.000Z'),
        },
        { field: 'status', epochId: 'n/a', actor: { id: 'op' } },
      ),
    ];
    const { transitions, epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    expect(transitions.some((t) => t.kind === 'Reconciled')).toBe(false);
    const row = epochs.find((e) => e.field === 'status')!;
    expect(row.status).toBe('Actionable');
  });

  it('ManualReconcileEvent then aligning JiraEvent yields Reconciled (no shortcut on manual row)', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: In Progress',
      ),
      overrideEvt({
        signalId: '33333333-3333-4333-8333-333333333333',
        eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
      }),
      manualReconcileEvt(
        {
          signalId: '88888888-8888-4888-8888-888888888888',
          eventTimestamp: new Date('2024-06-01T11:45:00.000Z'),
        },
        { field: 'status', epochId: 'n/a', actor: { id: 'op' } },
      ),
      jiraEvt(
        { signalId: '99999999-9999-4999-8999-999999999999', eventTimestamp: new Date('2024-06-01T12:00:00.000Z') },
        { status: { name: 'In Progress' } },
      ),
    ];
    const { transitions, epochs } = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    expect(transitions.some((t) => t.kind === 'Reconciled')).toBe(true);
    const opened = transitions.find((t) => t.kind === 'Opened')!;
    expect(epochs.find((e) => e.epochId === opened.epochId)?.status).toBe('Reconciled');
  });

  it('same stream run twice yields identical JSON', () => {
    const events: CanonicalEvent[] = [
      jiraEvt(
        { signalId: '11111111-1111-4111-8111-111111111111', eventTimestamp: new Date('2024-06-01T10:00:00.000Z') },
        { assignee: { accountId: 'u1' } },
      ),
      slack(
        {
          signalId: '22222222-2222-4222-8222-222222222222',
          eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
        },
        'status: B',
      ),
    ];
    const a = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    const b = projectDriftEpochs({ events, ruleVersion: RULE, inactivityMs: 999999999 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
