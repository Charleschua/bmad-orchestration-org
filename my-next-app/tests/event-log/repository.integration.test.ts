import { randomUUID } from 'crypto';

import { prisma } from '@/lib/db/client';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { GENESIS_HASH, canonicalLeaf, computeChainHash } from '@/lib/integrity/partition-chain';
import type { NewEvent } from '@/lib/db/event-log/types';

function makeEvent(partial?: Partial<NewEvent>): NewEvent {
  return {
    signalId: partial?.signalId ?? randomUUID(),
    eventTimestamp: partial?.eventTimestamp ?? new Date('2026-05-01T12:00:00.000Z'),
    threadId: partial?.threadId ?? 'thread-alpha',
    jiraId: partial?.jiraId ?? 'PROJ-1',
    eventType: partial?.eventType ?? 'SlackSignalEvent',
    payload: partial?.payload ?? { text: 'status is done' },
    ruleVersion: partial?.ruleVersion ?? 'v1',
    schemaVersion: partial?.schemaVersion ?? '1',
  };
}

describe('EventLogRepository', () => {
  const repo = new EventLogRepository();

  beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE TABLE event_log RESTART IDENTITY CASCADE`;
  });

  it('persists a fixture event with all required columns', async () => {
    const input = makeEvent();
    const stored = await repo.append(input);
    expect(stored).not.toBeNull();
    expect(stored!.signalId).toBe(input.signalId);
    expect(stored!.threadId).toBe('thread-alpha');
    expect(stored!.jiraId).toBe('PROJ-1');
    expect(stored!.eventType).toBe('SlackSignalEvent');
    expect(stored!.payload).toEqual(input.payload);
    expect(stored!.ruleVersion).toBe('v1');
    expect(stored!.schemaVersion).toBe('1');
    // merkle_hash is now system-computed on append (Story 2.4)
    const expectedHash = computeChainHash(GENESIS_HASH, canonicalLeaf(input));
    expect(stored!.merkleHash).toBe(expectedHash);
    expect(stored!.ingestSeq > 0n).toBe(true);
    expect(stored!.ingestedAt).toBeInstanceOf(Date);

    const byPk = await repo.readById(stored!.ingestSeq);
    expect(byPk).not.toBeNull();
    expect(byPk!.ingestSeq).toBe(stored!.ingestSeq);
  });

  it('second append with same signal_id no-ops and leaves a single row', async () => {
    const input = makeEvent();
    const first = await repo.append(input);
    const second = await repo.append({
      ...input,
      eventTimestamp: new Date('2026-05-02T12:00:00.000Z'),
    });
    expect(first).not.toBeNull();
    expect(second).toBeNull();

    const count = await prisma.event_log.count();
    expect(count).toBe(1);

    const row = await repo.readById(first!.ingestSeq);
    expect(row!.eventTimestamp.toISOString()).toBe('2026-05-01T12:00:00.000Z');
  });

  it('assigns monotonically increasing ingest_seq for distinct signal_ids', async () => {
    const a = await repo.append(makeEvent({ signalId: randomUUID() }));
    const b = await repo.append(makeEvent({ signalId: randomUUID() }));
    const c = await repo.append(makeEvent({ signalId: randomUUID() }));
    expect(a!.ingestSeq < b!.ingestSeq).toBe(true);
    expect(b!.ingestSeq < c!.ingestSeq).toBe(true);
  });

  it('readByThread orders by event_timestamp then signal_id', async () => {
    const s1 = randomUUID();
    const s2 = randomUUID();
    await repo.append(
      makeEvent({
        signalId: s1,
        threadId: 't-shared',
        eventTimestamp: new Date('2026-05-01T10:00:00.000Z'),
      }),
    );
    await repo.append(
      makeEvent({
        signalId: s2,
        threadId: 't-shared',
        eventTimestamp: new Date('2026-05-01T10:00:00.000Z'),
      }),
    );

    const list = await repo.readByThread('t-shared');
    expect(list).toHaveLength(2);
    const sorted = [...list].sort((x, y) => {
      const ta = x.eventTimestamp.getTime() - y.eventTimestamp.getTime();
      if (ta !== 0) return ta;
      return x.signalId.localeCompare(y.signalId);
    });
    expect(list.map((e) => e.signalId)).toEqual(sorted.map((e) => e.signalId));
  });

  it('append rejects malformed signal_id', async () => {
    await expect(repo.append(makeEvent({ signalId: 'not-a-uuid' }))).rejects.toThrow(
      'signalId must be a valid UUID',
    );
  });

  it('append rejects empty threadId', async () => {
    await expect(repo.append(makeEvent({ threadId: '' }))).rejects.toThrow(
      'threadId must be non-empty',
    );
  });

  it('readByThread rejects empty threadId', async () => {
    await expect(repo.readByThread('')).rejects.toThrow('threadId must be non-empty');
  });
});
