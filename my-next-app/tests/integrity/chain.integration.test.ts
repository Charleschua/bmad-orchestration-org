import { randomUUID } from 'node:crypto';

import { prisma } from '@/lib/db/client';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { GENESIS_HASH, canonicalLeaf, computeChainHash } from '@/lib/integrity/partition-chain';
import { buildDlqEvent, buildDlqRecoveryEvent } from '@/lib/ingestion/dlq';
import { ingestJiraFromHttp, ingestSlackFromHttp } from '@/lib/ingestion/pipeline';
import type { NewEvent } from '@/lib/db/event-log/types';

function makeEvent(partial?: Partial<NewEvent>): NewEvent {
  return {
    signalId: partial?.signalId ?? randomUUID(),
    eventTimestamp: partial?.eventTimestamp ?? new Date('2026-05-01T12:00:00.000Z'),
    threadId: partial?.threadId ?? 'thread-chain-test',
    jiraId: partial?.jiraId ?? 'PROJ-1',
    eventType: partial?.eventType ?? 'SlackSignalEvent',
    payload: partial?.payload ?? { text: 'status update' },
    ruleVersion: partial?.ruleVersion ?? 'v1',
    schemaVersion: partial?.schemaVersion ?? '1',
  };
}

describe('Merkle hash-chain integration', () => {
  const repo = new EventLogRepository();

  beforeAll(() => {
    if (!process.env.DATABASE_URL_TEST) {
      throw new Error(
        'DATABASE_URL_TEST is not set. Integration tests require a dedicated test database.',
      );
    }
  });

  beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE TABLE event_log RESTART IDENTITY CASCADE`;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });



  describe('merkle_hash on append (AC #3)', () => {
    it('first row in a new thread gets SHA-256(GENESIS_HASH + leaf)', async () => {
      const event = makeEvent({ threadId: 'thread-genesis' });
      const stored = await repo.append(event);
      expect(stored).not.toBeNull();

      const expectedLeaf = canonicalLeaf(event);
      const expectedHash = computeChainHash(GENESIS_HASH, expectedLeaf);
      expect(stored!.merkleHash).toBe(expectedHash);
    });

    it('second row gets SHA-256(row1Hash + leaf2)', async () => {
      const thread = 'thread-two-row';
      const e1 = makeEvent({ threadId: thread, signalId: randomUUID() });
      const e2 = makeEvent({ threadId: thread, signalId: randomUUID() });

      const r1 = await repo.append(e1);
      const r2 = await repo.append(e2);
      expect(r1).not.toBeNull();
      expect(r2).not.toBeNull();

      const leaf1 = canonicalLeaf(e1);
      const hash1 = computeChainHash(GENESIS_HASH, leaf1);
      const leaf2 = canonicalLeaf(e2);
      const hash2 = computeChainHash(hash1, leaf2);

      expect(r1!.merkleHash).toBe(hash1);
      expect(r2!.merkleHash).toBe(hash2);
    });

    it('append uses last non-null merkle_hash when latest row has null (legacy gap)', async () => {
      const thread = 'thread-null-head';
      const e1 = makeEvent({ threadId: thread, signalId: randomUUID() });
      const e2 = makeEvent({ threadId: thread, signalId: randomUUID() });
      const e3 = makeEvent({ threadId: thread, signalId: randomUUID() });

      const r1 = await repo.append(e1);
      const r2 = await repo.append(e2);
      expect(r1).not.toBeNull();
      expect(r2).not.toBeNull();

      const h1 = computeChainHash(GENESIS_HASH, canonicalLeaf(e1));
      expect(r1!.merkleHash).toBe(h1);

      await prisma.$executeRaw`
        UPDATE event_log SET merkle_hash = NULL
        WHERE signal_id = ${e2.signalId}::uuid
      `;

      const r3 = await repo.append(e3);
      expect(r3).not.toBeNull();
      const h3 = computeChainHash(h1, canonicalLeaf(e3));
      expect(r3!.merkleHash).toBe(h3);
    });

    it('duplicate insert is a no-op and does not move the chain', async () => {
      const thread = 'thread-dup-chain';
      const e1 = makeEvent({ threadId: thread, signalId: randomUUID() });
      const e2 = makeEvent({ threadId: thread, signalId: randomUUID() });
      const dupE1 = { ...e1 };

      const r1 = await repo.append(e1);
      const rDup = await repo.append(dupE1); // duplicate of e1 — no-op
      const r2 = await repo.append(e2);

      expect(r1).not.toBeNull();
      expect(rDup).toBeNull(); // confirmed no-op

      // Chain should be: genesis → r1 → r2 (dup did not insert a row)
      const leaf1 = canonicalLeaf(e1);
      const hash1 = computeChainHash(GENESIS_HASH, leaf1);
      const leaf2 = canonicalLeaf(e2);
      const hash2 = computeChainHash(hash1, leaf2);

      expect(r1!.merkleHash).toBe(hash1);
      expect(r2!.merkleHash).toBe(hash2);

      expect(await prisma.event_log.count()).toBe(2);
    });

    it('different thread partitions have independent chains', async () => {
      const eA = makeEvent({ threadId: 'thread-A', signalId: randomUUID() });
      const eB = makeEvent({ threadId: 'thread-B', signalId: randomUUID() });

      const rA = await repo.append(eA);
      const rB = await repo.append(eB);

      const hashA = computeChainHash(GENESIS_HASH, canonicalLeaf(eA));
      const hashB = computeChainHash(GENESIS_HASH, canonicalLeaf(eB));

      expect(rA!.merkleHash).toBe(hashA);
      expect(rB!.merkleHash).toBe(hashB);
      expect(rA!.merkleHash).not.toBe(rB!.merkleHash);
    });
  });

  describe('verifyPartitionChain via verifyThreadIntegrity (AC #3)', () => {
    it('returns ok=true and correct root after several appends', async () => {
      const thread = 'thread-verify-ok';
      await repo.append(makeEvent({ threadId: thread, signalId: randomUUID() }));
      await repo.append(makeEvent({ threadId: thread, signalId: randomUUID() }));
      await repo.append(makeEvent({ threadId: thread, signalId: randomUUID() }));

      const result = await repo.verifyThreadIntegrity(thread);
      expect(result.ok).toBe(true);
      expect(result.firstBadIngestSeq).toBeUndefined();
      expect(result.root).toMatch(/^[0-9a-f]{64}$/);
    });

    it('returns ok=false when a row payload is corrupted in DB', async () => {
      const thread = 'thread-verify-tamper';
      await repo.append(makeEvent({ threadId: thread, signalId: randomUUID() }));
      await repo.append(makeEvent({ threadId: thread, signalId: randomUUID() }));

      // Corrupt the first row's payload directly via raw SQL (subquery to target first row)
      await prisma.$executeRaw`
        UPDATE event_log
        SET payload = '{"text":"TAMPERED"}'::jsonb
        WHERE ingest_seq = (
          SELECT ingest_seq FROM event_log
          WHERE thread_id = ${thread}
          ORDER BY ingest_seq ASC
          LIMIT 1
        )
      `;

      const result = await repo.verifyThreadIntegrity(thread);
      expect(result.ok).toBe(false);
      expect(result.firstBadIngestSeq).toBeDefined();
    });

    it('empty thread returns ok=true with GENESIS_HASH root', async () => {
      const result = await repo.verifyThreadIntegrity('thread-empty-xyz');
      expect(result).toEqual({ ok: true, root: GENESIS_HASH });
    });
  });

  describe('DLQ — no DLQ row on duplicate (AC #1)', () => {
    it('Slack duplicate resubmission writes no DLQ row', async () => {
      const raw = JSON.stringify({
        type: 'event_callback',
        team_id: 'T2',
        event: { type: 'message', channel: 'C2', text: 'WEVE-5 test', ts: '1715100000.000200' },
      });
      const headers = new Headers();
      await ingestSlackFromHttp({ rawBody: raw, headers });
      await ingestSlackFromHttp({ rawBody: raw, headers });
      await ingestSlackFromHttp({ rawBody: raw, headers });

      expect(await prisma.event_log.count()).toBe(1);
      expect(
        await prisma.event_log.count({ where: { event_type: 'SystemGeneratedEvent' } }),
      ).toBe(0);
    });

    it('Jira duplicate resubmission writes no DLQ row', async () => {
      const raw = JSON.stringify({
        webhookEvent: 'jira:issue_updated',
        timestamp: 1715200000456,
        issue: { key: 'WEVE-6', fields: { summary: 'dup', status: { name: 'Done', id: '2' } } },
      });
      const headers = new Headers();
      await ingestJiraFromHttp({ rawBody: raw, headers });
      await ingestJiraFromHttp({ rawBody: raw, headers });

      expect(await prisma.event_log.count()).toBe(1);
      expect(
        await prisma.event_log.count({ where: { event_type: 'SystemGeneratedEvent' } }),
      ).toBe(0);
    });
  });

  describe('DLQ recovery event (AC #2)', () => {
    it('buildDlqRecoveryEvent produces a valid SystemGeneratedEvent with dlq_recovery subsystem', async () => {
      const dlqEvent = buildDlqEvent('slack', 'INGEST_SLACK_SHAPE', 'bad shape');
      const dlqRow = await repo.append(dlqEvent);
      expect(dlqRow).not.toBeNull();

      const recoveryEvent = buildDlqRecoveryEvent(
        'slack',
        dlqRow!.signalId,
        dlqRow!.ingestSeq.toString(),
        'Fixed missing event.channel field',
        '{"type":"message","channel":"C1"}',
      );

      const recoveryRow = await repo.append(recoveryEvent);
      expect(recoveryRow).not.toBeNull();
      expect(recoveryRow!.eventType).toBe('SystemGeneratedEvent');

      const payload = recoveryRow!.payload;
      expect(payload.subsystem).toBe('dlq_recovery');
      expect(payload.dlqSignalId).toBe(dlqRow!.signalId);
      expect(payload.dlqIngestSeq).toBe(dlqRow!.ingestSeq.toString());
      expect(payload.note).toBe('Fixed missing event.channel field');
      expect(payload.repairedPayloadPreview).toBe('{"type":"message","channel":"C1"}');
    });

    it('recovery events are append-only and chain-linked in the DLQ thread', async () => {
      const dlqEvent = buildDlqEvent('jira', 'INGEST_JIRA_SHAPE', 'bad jira shape');
      await repo.append(dlqEvent);

      const recovery1 = buildDlqRecoveryEvent('jira', dlqEvent.signalId, undefined, 'First repair attempt');
      const recovery2 = buildDlqRecoveryEvent('jira', dlqEvent.signalId, undefined, 'Second repair attempt');
      await repo.append(recovery1);
      await repo.append(recovery2);

      const thread = 'dlq:ingestion:jira';
      const result = await repo.verifyThreadIntegrity(thread);
      expect(result.ok).toBe(true);

      const rows = await repo.readByThreadBySeq(thread);
      expect(rows).toHaveLength(3);
    });

    it('recovery event with different signalId is not a duplicate (AC #2 — re-entry gated)', async () => {
      const dlqEvent = buildDlqEvent('slack', 'INGEST_SLACK_SHAPE', 'oops');
      const dlqRow = await repo.append(dlqEvent);

      const r1 = buildDlqRecoveryEvent('slack', dlqRow!.signalId, undefined, 'repair note');
      const r2 = buildDlqRecoveryEvent('slack', dlqRow!.signalId, undefined, 'repair note');
      // Each recovery gets a fresh randomUUID — not a duplicate of each other
      const a = await repo.append(r1);
      const b = await repo.append(r2);
      expect(a).not.toBeNull();
      expect(b).not.toBeNull();
    });

    it('recovery route happy path: POST /api/ingest/dlq-recovery returns ingestSeq', async () => {
      const dlqEvent = buildDlqEvent('slack', 'INGEST_SLACK_SHAPE', 'bad shape');
      const dlqRow = await repo.append(dlqEvent);
      expect(dlqRow).not.toBeNull();

      // Simulate the route handler directly (no HTTP server needed)
      const { POST } = await import('@/app/api/ingest/dlq-recovery/route');
      const { NextRequest } = await import('next/server');

      const body = JSON.stringify({
        vendor: 'slack',
        dlqSignalId: dlqRow!.signalId,
        dlqIngestSeq: dlqRow!.ingestSeq.toString(),
        note: 'Repaired missing field',
      });

      const req = new NextRequest('http://localhost/api/ingest/dlq-recovery', {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json' },
      });

      const res = await POST(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.duplicate).toBe(false);
      expect(typeof json.ingestSeq).toBe('string');
    });

    it('recovery route returns 404 when dlqSignalId does not exist', async () => {
      const { POST } = await import('@/app/api/ingest/dlq-recovery/route');
      const { NextRequest } = await import('next/server');
      const body = JSON.stringify({
        vendor: 'slack',
        dlqSignalId: '00000000-0000-4000-8000-000000000099',
        note: 'n/a',
      });
      const req = new NextRequest('http://localhost/api/ingest/dlq-recovery', {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json' },
      });
      const res = await POST(req);
      expect(res.status).toBe(404);
    });

    it('recovery route returns 400 when signal is not an ingestion_dlq row', async () => {
      const dlqEvent = buildDlqEvent('slack', 'INGEST_SLACK_SHAPE', 'bad');
      const dlqRow = await repo.append(dlqEvent);
      const rec = buildDlqRecoveryEvent('slack', dlqRow!.signalId, undefined, 'first recovery');
      const recRow = await repo.append(rec);
      expect(recRow).not.toBeNull();

      const { POST } = await import('@/app/api/ingest/dlq-recovery/route');
      const { NextRequest } = await import('next/server');
      const body = JSON.stringify({
        vendor: 'slack',
        dlqSignalId: recRow!.signalId,
        note: 'should fail — recovery row is not dlq',
      });
      const req = new NextRequest('http://localhost/api/ingest/dlq-recovery', {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json' },
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
      const j = await res.json();
      expect(j.error).toBe('not_dlq_row');
    });
  });
});
