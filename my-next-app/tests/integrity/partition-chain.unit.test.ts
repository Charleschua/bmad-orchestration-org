import { createHash } from 'node:crypto';

import {
  GENESIS_HASH,
  canonicalLeaf,
  computeChainHash,
  verifyPartitionChain,
} from '@/lib/integrity/partition-chain';
import type { LeafInput } from '@/lib/integrity/partition-chain';
import type { CanonicalEvent } from '@/lib/db/event-log/types';

const UUID_A = '00000000-0000-0000-0000-000000000001';
const UUID_B = '00000000-0000-0000-0000-000000000002';
const TS_A = new Date('2026-05-01T10:00:00.000Z');
const TS_B = new Date('2026-05-01T11:00:00.000Z');

function makeLeaf(overrides: Partial<LeafInput> = {}): LeafInput {
  return {
    signalId: UUID_A,
    eventTimestamp: TS_A,
    threadId: 'thread-test',
    jiraId: 'PROJ-1',
    eventType: 'SlackSignalEvent',
    payload: { text: 'hello' },
    ruleVersion: 'v1',
    schemaVersion: '1',
    ...overrides,
  };
}

function makeRow(
  leaf: LeafInput,
  ingestSeq: bigint,
  merkleHash: string,
): CanonicalEvent {
  return {
    ingestSeq,
    signalId: leaf.signalId,
    eventTimestamp: leaf.eventTimestamp,
    threadId: leaf.threadId,
    jiraId: leaf.jiraId,
    eventType: leaf.eventType as CanonicalEvent['eventType'],
    payload: leaf.payload,
    ruleVersion: leaf.ruleVersion,
    schemaVersion: leaf.schemaVersion,
    merkleHash,
    ingestedAt: new Date(),
  };
}

describe('GENESIS_HASH', () => {
  it('is 64 lowercase hex zeros', () => {
    expect(GENESIS_HASH).toHaveLength(64);
    expect(GENESIS_HASH).toMatch(/^0{64}$/);
  });
});

describe('canonicalLeaf', () => {
  it('produces a stable string for a fixed input', () => {
    const leaf = makeLeaf();
    const result = canonicalLeaf(leaf);
    expect(result).toBe(
      `${UUID_A}\x00${TS_A.toISOString()}\x00thread-test\x00PROJ-1\x00SlackSignalEvent\x00{"text":"hello"}\x00v1\x001`,
    );
  });

  it('uses empty string for null jiraId', () => {
    const leaf = makeLeaf({ jiraId: null });
    const result = canonicalLeaf(leaf);
    expect(result).toContain('\x00\x00SlackSignalEvent');
  });

  it('serializes payload keys in sorted order (stable JSON)', () => {
    const leafZ = makeLeaf({ payload: { z: 1, a: 2, m: 3 } });
    const leafA = makeLeaf({ payload: { a: 2, m: 3, z: 1 } });
    expect(canonicalLeaf(leafZ)).toBe(canonicalLeaf(leafA));
  });

  it('omits undefined object keys (matches JSON.stringify omission semantics)', () => {
    const leafB = makeLeaf({ payload: { a: 1, b: undefined } });
    const leafNoB = makeLeaf({ payload: { a: 1 } });
    expect(canonicalLeaf(leafB)).toBe(canonicalLeaf(leafNoB));
  });

  it('normalizes undefined array elements to null', () => {
    const l1 = makeLeaf({ payload: { arr: [undefined] } });
    const l2 = makeLeaf({ payload: { arr: [null] } });
    expect(canonicalLeaf(l1)).toBe(canonicalLeaf(l2));
  });

  it('two events with distinct signalId produce distinct leaves', () => {
    const l1 = canonicalLeaf(makeLeaf({ signalId: UUID_A }));
    const l2 = canonicalLeaf(makeLeaf({ signalId: UUID_B }));
    expect(l1).not.toBe(l2);
  });
});

describe('computeChainHash', () => {
  it('matches SHA-256(prevHash + NUL + leaf) directly', () => {
    const leaf = canonicalLeaf(makeLeaf());
    const expected = createHash('sha256')
      .update(GENESIS_HASH + '\x00' + leaf)
      .digest('hex');
    expect(computeChainHash(GENESIS_HASH, leaf)).toBe(expected);
  });

  it('produces a 64-char hex string', () => {
    const hash = computeChainHash(GENESIS_HASH, canonicalLeaf(makeLeaf()));
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('verifyPartitionChain — golden vectors', () => {
  it('empty list returns ok with GENESIS_HASH as root', () => {
    const result = verifyPartitionChain([]);
    expect(result).toEqual({ ok: true, root: GENESIS_HASH });
  });

  it('single-row chain: golden hash matches manual computation', () => {
    const l1 = makeLeaf({ signalId: UUID_A, eventTimestamp: TS_A });
    const leaf1 = canonicalLeaf(l1);
    const hash1 = computeChainHash(GENESIS_HASH, leaf1);
    const row1 = makeRow(l1, 1n, hash1);

    const result = verifyPartitionChain([row1]);
    expect(result).toEqual({ ok: true, root: hash1 });
  });

  it('two-row chain: golden hash chain matches manual computation', () => {
    const l1 = makeLeaf({ signalId: UUID_A, eventTimestamp: TS_A });
    const l2 = makeLeaf({ signalId: UUID_B, eventTimestamp: TS_B });

    const leaf1 = canonicalLeaf(l1);
    const hash1 = computeChainHash(GENESIS_HASH, leaf1);
    const leaf2 = canonicalLeaf(l2);
    const hash2 = computeChainHash(hash1, leaf2);

    const row1 = makeRow(l1, 1n, hash1);
    const row2 = makeRow(l2, 2n, hash2);

    const result = verifyPartitionChain([row1, row2]);
    expect(result).toEqual({ ok: true, root: hash2 });
  });

  it('detects tampered merkle_hash on first row', () => {
    const l1 = makeLeaf({ signalId: UUID_A, eventTimestamp: TS_A });
    const leaf1 = canonicalLeaf(l1);
    const hash1 = computeChainHash(GENESIS_HASH, leaf1);
    const tampered = makeRow(l1, 1n, hash1.replace(/.$/, 'x'));

    const result = verifyPartitionChain([tampered]);
    expect(result.ok).toBe(false);
    expect(result.firstBadIngestSeq).toBe(1n);
  });

  it('detects tampered payload (hash mismatch) on second row', () => {
    const l1 = makeLeaf({ signalId: UUID_A, eventTimestamp: TS_A });
    const l2 = makeLeaf({ signalId: UUID_B, eventTimestamp: TS_B });

    const leaf1 = canonicalLeaf(l1);
    const hash1 = computeChainHash(GENESIS_HASH, leaf1);
    const leaf2 = canonicalLeaf(l2);
    const hash2 = computeChainHash(hash1, leaf2);

    const row1 = makeRow(l1, 1n, hash1);
    // Row 2 has correct stored hash but tampered payload — verify should catch mismatch
    const row2BadPayload: CanonicalEvent = {
      ...makeRow(l2, 2n, hash2),
      payload: { text: 'TAMPERED' },
    };

    const result = verifyPartitionChain([row1, row2BadPayload]);
    expect(result.ok).toBe(false);
    expect(result.firstBadIngestSeq).toBe(2n);
  });

  it('row with null merkle_hash fails immediately', () => {
    const l1 = makeLeaf({ signalId: UUID_A, eventTimestamp: TS_A });
    const row1: CanonicalEvent = { ...makeRow(l1, 1n, ''), merkleHash: null };

    const result = verifyPartitionChain([row1]);
    expect(result.ok).toBe(false);
    expect(result.firstBadIngestSeq).toBe(1n);
  });
});
