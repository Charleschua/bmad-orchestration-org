import type { CanonicalEvent } from '@/lib/db/event-log/types';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { buildEpochId } from '@/lib/evaluation/epoch-types';
import {
  jsonResponseForOperatorAction,
  processOperatorActionFromHttp,
} from '@/lib/operator/action-handler';

jest.mock('@/lib/db/event-log/repository');

const MockedRepo = EventLogRepository as jest.MockedClass<typeof EventLogRepository>;

const TEST_SECRET = 'unit-test-secret';

const RULE = 'weve-rules-1';
const SCHEMA = 'weve-schema-1';

/** Single-field drift epoch in Active status for thread-1 + WEVE-9 (matches unit epoch fixtures). */
function activeStatusEpochForOperator(threadId: string): CanonicalEvent[] {
  const t0 = new Date('2024-06-01T10:00:00.000Z');
  const t1 = new Date('2024-06-01T11:00:00.000Z');
  return [
    {
      ingestSeq: 1n,
      signalId: '11111111-1111-4111-8111-111111111111',
      eventTimestamp: t0,
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'JiraEvent',
      payload: { fields: { assignee: { accountId: 'u0' } } },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: t0,
    },
    {
      ingestSeq: 2n,
      signalId: '22222222-2222-4222-8222-222222222222',
      eventTimestamp: t1,
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'SlackSignalEvent',
      payload: { text: 'status: Done' },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: t1,
    },
  ];
}

function actionableStatusEpochForOperator(threadId: string): CanonicalEvent[] {
  const base = activeStatusEpochForOperator(threadId);
  const t2 = new Date('2024-06-01T11:30:00.000Z');
  return [
    ...base,
    {
      ingestSeq: 3n,
      signalId: '33333333-3333-4333-8333-333333333333',
      eventTimestamp: t2,
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'OverrideEvent',
      payload: { field: 'status' },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: t2,
    },
  ];
}

/** Ends with status epoch Reconciled for `status` (thread-1-shaped). */
function reconciledStatusEpochForOperator(threadId: string): CanonicalEvent[] {
  return [
    {
      ingestSeq: 1n,
      signalId: '11111111-1111-4111-8111-111111111111',
      eventTimestamp: new Date('2024-06-01T10:00:00.000Z'),
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'JiraEvent',
      payload: { fields: { assignee: { accountId: 'u1' } } },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: new Date('2024-06-01T10:00:00.000Z'),
    },
    {
      ingestSeq: 2n,
      signalId: '22222222-2222-4222-8222-222222222222',
      eventTimestamp: new Date('2024-06-01T11:00:00.000Z'),
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'SlackSignalEvent',
      payload: { text: 'status: In Progress' },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: new Date('2024-06-01T11:00:00.000Z'),
    },
    {
      ingestSeq: 3n,
      signalId: '33333333-3333-4333-8333-333333333333',
      eventTimestamp: new Date('2024-06-01T11:30:00.000Z'),
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'OverrideEvent',
      payload: { field: 'status' },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: new Date('2024-06-01T11:30:00.000Z'),
    },
    {
      ingestSeq: 4n,
      signalId: '44444444-4444-4444-8444-444444444444',
      eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
      threadId,
      jiraId: 'WEVE-9',
      eventType: 'JiraEvent',
      payload: { fields: { status: { name: 'In Progress' } } },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      merkleHash: null,
      ingestedAt: new Date('2024-06-01T12:00:00.000Z'),
    },
  ];
}

function minimalAppendResult(ingestSeq: bigint) {
  return {
    ingestSeq,
    signalId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    eventTimestamp: new Date('2024-06-01T12:00:00.000Z'),
    threadId: 't1',
    jiraId: 'WEVE-1',
    eventType: 'ManualVerifyEvent' as const,
    payload: {},
    ruleVersion: 'r1',
    schemaVersion: 's1',
    merkleHash: null,
    ingestedAt: new Date(),
  };
}

describe('operator action-handler (unit)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.OPERATOR_API_SECRET = TEST_SECRET;
    MockedRepo.mockImplementation(
      () =>
        ({
          readBySignalId: jest.fn().mockResolvedValue(null),
          readByThread: jest.fn().mockResolvedValue(activeStatusEpochForOperator('thread-1')),
          append: jest.fn().mockResolvedValue(minimalAppendResult(1n)),
        }) as unknown as EventLogRepository,
    );
  });

  afterEach(() => {
    delete process.env.OPERATOR_API_SECRET;
  });

  const authHeaders = () => new Headers({ 'x-weve-operator-secret': TEST_SECRET });

  const baseJson = (action: string, signalId: string, overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
      action,
      signalId,
      eventTimestamp: '2024-06-01T12:00:00.000Z',
      threadId: 'thread-1',
      jiraId: 'WEVE-9',
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      epochId: buildEpochId('thread-1', 'status', 0),
      field: 'status',
      actor: { id: 'op-1' },
      ...overrides,
    });

  it('maps confirm to ManualVerifyEvent on append', async () => {
    const append = jest.fn().mockResolvedValue(minimalAppendResult(5n));
    const readBySignalId = jest.fn().mockResolvedValue(null);
    const readByThread = jest.fn().mockResolvedValue(activeStatusEpochForOperator('thread-1'));
    MockedRepo.mockImplementation(
      () => ({ readBySignalId, readByThread, append }) as unknown as EventLogRepository,
    );

    const sid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', sid),
      headers: authHeaders(),
    });

    expect(r).toMatchObject({ status: 200, action: 'confirm', duplicate: false, ingestSeq: '5' });
    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({
        signalId: sid,
        eventType: 'ManualVerifyEvent',
        threadId: 'thread-1',
      }),
    );
  });

  it('maps ignore and sync_to_jira to ManualDismissEvent and ManualReconcileEvent', async () => {
    const append = jest.fn().mockResolvedValue(minimalAppendResult(1n));
    const readBySignalId = jest.fn().mockResolvedValue(null);
    const readByThread = jest.fn().mockResolvedValue(activeStatusEpochForOperator('thread-1'));
    MockedRepo.mockImplementation(
      () => ({ readBySignalId, readByThread, append }) as unknown as EventLogRepository,
    );

    const sid1 = '11111111-bbbb-4ccc-8ddd-111111111111';
    const sid2 = '22222222-bbbb-4ccc-8ddd-222222222222';
    await processOperatorActionFromHttp({
      rawBody: baseJson('ignore', sid1),
      headers: authHeaders(),
    });
    await processOperatorActionFromHttp({
      rawBody: baseJson('sync_to_jira', sid2),
      headers: authHeaders(),
    });
    expect(append.mock.calls[0]![0].eventType).toBe('ManualDismissEvent');
    expect(append.mock.calls[1]![0].eventType).toBe('ManualReconcileEvent');
  });

  it('returns duplicate when signalId already exists (short-circuit before epoch validation)', async () => {
    const append = jest.fn();
    const readBySignalId = jest.fn().mockResolvedValue(minimalAppendResult(42n));
    const readByThread = jest.fn();
    MockedRepo.mockImplementation(
      () => ({ readBySignalId, readByThread, append }) as unknown as EventLogRepository,
    );
    const sid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', sid),
      headers: authHeaders(),
    });
    expect(r).toMatchObject({ duplicate: true, ingestSeq: '42' });
    expect(append).not.toHaveBeenCalled();
    expect(readByThread).not.toHaveBeenCalled();
  });

  it('returns duplicate when append yields null (race)', async () => {
    const append = jest.fn().mockResolvedValue(null);
    MockedRepo.mockImplementation(
      () =>
        ({
          readBySignalId: jest.fn().mockResolvedValue(null),
          readByThread: jest.fn().mockResolvedValue(activeStatusEpochForOperator('thread-1')),
          append,
        }) as unknown as EventLogRepository,
    );
    const sid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', sid),
      headers: authHeaders(),
    });
    expect(r).toMatchObject({ duplicate: true, ingestSeq: undefined });
  });

  it('jsonResponseForOperatorAction response body never includes internal event type names', async () => {
    const res = jsonResponseForOperatorAction({
      status: 200,
      ok: true,
      action: 'confirm',
      duplicate: false,
      ingestSeq: '1',
    });
    const text = await res.text();
    expect(text).not.toMatch(/Manual/);
    expect(text).toContain('"confirm"');
  });

  it('rejects invalid_action', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('nope', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_action' });
  });

  it('enforces OPERATOR_API_SECRET header check', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: new Headers({ 'x-weve-operator-secret': 'bad' }),
    });
    expect(r).toEqual({ status: 401, error: 'operator_secret_invalid' });
  });

  it('returns 503 when OPERATOR_API_SECRET is not configured', async () => {
    delete process.env.OPERATOR_API_SECRET;
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: new Headers(),
    });
    expect(r).toEqual({ status: 503, error: 'operator_secret_not_configured' });
  });

  it('returns 503 when OPERATOR_API_SECRET is empty string', async () => {
    process.env.OPERATOR_API_SECRET = '';
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: new Headers(),
    });
    expect(r).toEqual({ status: 503, error: 'operator_secret_not_configured' });
  });

  it('rejects invalid_signal_id (not a UUID)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'not-a-uuid'),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_signal_id' });
  });

  it('rejects invalid_thread_id (empty string)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { threadId: '' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_thread_id' });
  });

  it('rejects invalid_thread_id (whitespace-only)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { threadId: '   ' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_thread_id' });
  });

  it('rejects invalid_jira_id (empty string)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { jiraId: '' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_jira_id' });
  });

  it('rejects invalid_jira_id (non-string, non-null)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { jiraId: 42 }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_jira_id' });
  });

  it('rejects jira_id_required_for_sync when sync_to_jira with null jiraId', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('sync_to_jira', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { jiraId: null }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'jira_id_required_for_sync' });
  });

  it('rejects invalid_rule_version (whitespace-only)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { ruleVersion: '  ' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_rule_version' });
  });

  it('rejects invalid_schema_version (whitespace-only)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { schemaVersion: '  ' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_schema_version' });
  });

  it('rejects invalid_epoch_id (whitespace-only)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { epochId: '  ' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_epoch_id' });
  });

  it('rejects invalid_field (unknown value)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { field: 'not_a_field' }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_field' });
  });

  it('rejects invalid_actor_id (whitespace-only)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', { actor: { id: '   ' } }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_actor_id' });
  });

  it('rejects invalid_actor_display_name (empty string)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', {
        actor: { id: 'op-1', displayName: '' },
      }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_actor_display_name' });
  });

  it('rejects invalid_actor_display_name (non-string)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', {
        actor: { id: 'op-1', displayName: 99 },
      }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_actor_display_name' });
  });

  it('rejects missing_event_timestamp when eventTimestamp omitted', async () => {
    const body = JSON.stringify({
      action: 'confirm',
      signalId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      threadId: 'thread-1',
      jiraId: 'WEVE-9',
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
      epochId: buildEpochId('thread-1', 'status', 0),
      field: 'status',
      actor: { id: 'op-1' },
    });
    const r = await processOperatorActionFromHttp({ rawBody: body, headers: authHeaders() });
    expect(r).toEqual({ status: 400, error: 'missing_event_timestamp' });
  });

  it('rejects invalid_event_timestamp (non-parseable string)', async () => {
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', {
        eventTimestamp: 'not-a-date',
      }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 400, error: 'invalid_event_timestamp' });
  });

  it('returns 409 epoch_not_found when projection has no matching open row', async () => {
    MockedRepo.mockImplementation(
      () =>
        ({
          readBySignalId: jest.fn().mockResolvedValue(null),
          readByThread: jest.fn().mockResolvedValue([]),
          append: jest.fn(),
        }) as unknown as EventLogRepository,
    );
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 409, error: 'epoch_not_found' });
  });

  it('returns 409 epoch_invalid_state when confirm but epoch is Actionable', async () => {
    MockedRepo.mockImplementation(
      () =>
        ({
          readBySignalId: jest.fn().mockResolvedValue(null),
          readByThread: jest.fn().mockResolvedValue(actionableStatusEpochForOperator('thread-1')),
          append: jest.fn(),
        }) as unknown as EventLogRepository,
    );
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 409, error: 'epoch_invalid_state' });
  });

  it('returns 409 epoch_closed when drift row already Reconciled', async () => {
    MockedRepo.mockImplementation(
      () =>
        ({
          readBySignalId: jest.fn().mockResolvedValue(null),
          readByThread: jest.fn().mockResolvedValue(reconciledStatusEpochForOperator('thread-1')),
          append: jest.fn(),
        }) as unknown as EventLogRepository,
    );
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('sync_to_jira', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 409, error: 'epoch_closed' });
  });

  it('returns 500 internal_error when repo.append throws', async () => {
    MockedRepo.mockImplementation(
      () =>
        ({
          readBySignalId: jest.fn().mockResolvedValue(null),
          readByThread: jest.fn().mockResolvedValue(activeStatusEpochForOperator('thread-1')),
          append: jest.fn().mockRejectedValue(new Error('db connection failed')),
        }) as unknown as EventLogRepository,
    );
    const r = await processOperatorActionFromHttp({
      rawBody: baseJson('confirm', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 500, error: 'internal_error' });
  });
});
