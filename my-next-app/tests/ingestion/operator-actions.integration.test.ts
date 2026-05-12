import { prisma } from '@/lib/db/client';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { buildEpochId } from '@/lib/evaluation/epoch-types';
import {
  type OperatorActionJsonResponse,
  jsonResponseForOperatorAction,
  processOperatorActionFromHttp,
} from '@/lib/operator/action-handler';

const RULE = 'weve-rules-1';
const SCHEMA = 'weve-schema-1';

async function seedActiveStatusEpoch(threadId: string): Promise<string> {
  const repo = new EventLogRepository();
  const t0 = new Date('2024-06-01T10:00:00.000Z');
  const t1 = new Date('2024-06-01T11:00:00.000Z');
  await repo.append({
    signalId: '11111111-1111-4111-8111-111111111111',
    eventTimestamp: t0,
    threadId,
    jiraId: 'WEVE-50',
    eventType: 'JiraEvent',
    payload: { fields: { assignee: { accountId: 'u0' } } },
    ruleVersion: RULE,
    schemaVersion: SCHEMA,
  });
  await repo.append({
    signalId: '22222222-2222-4222-8222-222222222222',
    eventTimestamp: t1,
    threadId,
    jiraId: 'WEVE-50',
    eventType: 'SlackSignalEvent',
    payload: { text: 'status: Done' },
    ruleVersion: RULE,
    schemaVersion: SCHEMA,
  });
  return buildEpochId(threadId, 'status', 0);
}

function baseBody(
  action: 'confirm' | 'ignore' | 'sync_to_jira',
  signalId: string,
  ctx: { threadId: string; epochId: string },
) {
  return JSON.stringify({
    action,
    signalId,
    eventTimestamp: '2024-06-01T12:00:00.000Z',
    threadId: ctx.threadId,
    jiraId: 'WEVE-50',
    ruleVersion: RULE,
    schemaVersion: SCHEMA,
    epochId: ctx.epochId,
    field: 'status',
    actor: { id: 'user-1', displayName: 'Test Operator' },
  });
}

describe('operator actions (integration)', () => {
  beforeAll(() => {
    if (!process.env.DATABASE_URL_TEST) {
      throw new Error(
        'DATABASE_URL_TEST is not set. Integration tests require a dedicated test database — never run against DATABASE_URL directly.',
      );
    }
    process.env.OPERATOR_API_SECRET = 'test-operator-secret';
  });

  beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE TABLE event_log RESTART IDENTITY CASCADE`;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const authHeaders = () =>
    new Headers({ 'x-weve-operator-secret': process.env.OPERATOR_API_SECRET! });

  it('appends ManualVerifyEvent for confirm', async () => {
    const threadId = 'thread-op-1';
    const epochId = await seedActiveStatusEpoch(threadId);
    const sid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const r = await processOperatorActionFromHttp({
      rawBody: baseBody('confirm', sid, { threadId, epochId }),
      headers: authHeaders(),
    });
    expect(r).toMatchObject({ status: 200, ok: true, action: 'confirm', duplicate: false });
    const row = await prisma.event_log.findFirst({ where: { signal_id: sid } });
    expect(row?.event_type).toBe('ManualVerifyEvent');
    const payload = row!.payload as Record<string, unknown>;
    expect(payload.epochId).toBe(epochId);
    expect(payload.field).toBe('status');
  });

  it('appends ManualDismissEvent and ManualReconcileEvent', async () => {
    const tid1 = 'thread-op-ignore';
    const tid2 = 'thread-op-sync';
    const eid1 = await seedActiveStatusEpoch(tid1);
    const eid2 = await seedActiveStatusEpoch(tid2);
    const sid1 = '11111111-bbbb-4ccc-8ddd-111111111111';
    const sid2 = '22222222-bbbb-4ccc-8ddd-222222222222';
    const a = await processOperatorActionFromHttp({
      rawBody: baseBody('ignore', sid1, { threadId: tid1, epochId: eid1 }),
      headers: authHeaders(),
    });
    const b = await processOperatorActionFromHttp({
      rawBody: baseBody('sync_to_jira', sid2, { threadId: tid2, epochId: eid2 }),
      headers: authHeaders(),
    });
    expect(a).toMatchObject({ action: 'ignore' });
    expect(b).toMatchObject({ action: 'sync_to_jira' });
    const r1 = await prisma.event_log.findFirst({ where: { signal_id: sid1 } });
    const r2 = await prisma.event_log.findFirst({ where: { signal_id: sid2 } });
    expect(r1?.event_type).toBe('ManualDismissEvent');
    expect(r2?.event_type).toBe('ManualReconcileEvent');
  });

  it('treats duplicate signalId as idempotent', async () => {
    const threadId = 'thread-op-dup';
    const epochId = await seedActiveStatusEpoch(threadId);
    const sid = '33333333-bbbb-4ccc-8ddd-333333333333';
    const h = authHeaders();
    const first = await processOperatorActionFromHttp({
      rawBody: baseBody('confirm', sid, { threadId, epochId }),
      headers: h,
    });
    const second = await processOperatorActionFromHttp({
      rawBody: baseBody('confirm', sid, { threadId, epochId }),
      headers: h,
    });
    expect(first).toMatchObject({ duplicate: false });
    expect(second).toMatchObject({ duplicate: true });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    type Ok = Extract<OperatorActionJsonResponse, { status: 200 }>;
    expect((second as Ok).ingestSeq).toBe((first as Ok).ingestSeq);
    expect(await prisma.event_log.count()).toBe(3);
  });

  it('returns 409 epoch_not_found when epochId does not match projection', async () => {
    const threadId = 'thread-op-bad';
    await seedActiveStatusEpoch(threadId);
    const badEpoch = buildEpochId(threadId, 'status', 99);
    const r = await processOperatorActionFromHttp({
      rawBody: baseBody('confirm', 'bbbbbbbb-bbbb-4ccc-8ddd-bbbbbbbbbbbb', {
        threadId,
        epochId: badEpoch,
      }),
      headers: authHeaders(),
    });
    expect(r).toEqual({ status: 409, error: 'epoch_not_found' });
    expect(await prisma.event_log.count()).toBe(2);
  });

  it('HTTP response body never contains internal Manual* type names', async () => {
    const threadId = 'thread-op-http';
    const epochId = await seedActiveStatusEpoch(threadId);
    const sid = '44444444-bbbb-4ccc-8ddd-444444444444';
    const res = jsonResponseForOperatorAction(
      await processOperatorActionFromHttp({
        rawBody: baseBody('confirm', sid, { threadId, epochId }),
        headers: authHeaders(),
      }),
    );
    const text = await res.text();
    expect(text).not.toMatch(/Manual/);
    expect(text).toContain('"confirm"');
  });

  it('rejects invalid operator secret when configured', async () => {
    const threadId = 'thread-op-auth';
    const epochId = await seedActiveStatusEpoch(threadId);
    const bad = await processOperatorActionFromHttp({
      rawBody: baseBody('confirm', '55555555-bbbb-4ccc-8ddd-555555555555', { threadId, epochId }),
      headers: new Headers({ 'x-weve-operator-secret': 'wrong' }),
    });
    expect(bad).toEqual({ status: 401, error: 'operator_secret_invalid' });
  });

  it('Merkle hash chain remains valid after operator event append', async () => {
    const threadId = 'thread-op-chain';
    const epochId = await seedActiveStatusEpoch(threadId);
    const sid = '66666666-bbbb-4ccc-8ddd-666666666666';
    await processOperatorActionFromHttp({
      rawBody: baseBody('confirm', sid, { threadId, epochId }),
      headers: authHeaders(),
    });
    const repo = new EventLogRepository();
    const result = await repo.verifyThreadIntegrity(threadId);
    expect(result.ok).toBe(true);
    expect(result.firstBadIngestSeq).toBeUndefined();
  });
});
