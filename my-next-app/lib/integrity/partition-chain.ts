import { createHash } from 'node:crypto';

import type { CanonicalEvent } from '@/lib/db/event-log/types';

/**
 * Canonical serialization and hash-chain verification for event_log partitions.
 *
 * Chain design (Architecture §10):
 * - Each row's merkle_hash = SHA-256(prevHash + NUL + canonicalLeaf)
 * - Genesis row uses GENESIS_HASH as prevHash
 * - Chain is ordered by ingest_seq ASC (persisted append order)
 * - Leaf preimage excludes ingest_seq, ingested_at, merkle_hash so the chain
 *   is content-defined and stable under replay
 *
 * Canonical leaf field order (exact, NUL-delimited):
 *   signal_id | event_timestamp (ISO 8601 UTC) | thread_id | jira_id (or "") |
 *   event_type | payload (JSON, keys sorted recursively) | rule_version | schema_version
 */

/** 64-char hex zero string — stable genesis hash for the first row in any partition. */
export const GENESIS_HASH = '0'.repeat(64);

/**
 * Minimum shape required to compute a canonical leaf.
 * Satisfied by both NewEvent and CanonicalEvent.
 */
export type LeafInput = {
  signalId: string;
  eventTimestamp: Date;
  threadId: string;
  jiraId: string | null;
  eventType: string;
  payload: Record<string, unknown>;
  ruleVersion: string;
  schemaVersion: string;
};

/** Recursively sort all object keys for stable JSON serialization. */
function stableJson(value: unknown): string {
  if (value === undefined) {
    return 'null';
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((v) => stableJson(v === undefined ? null : v)).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs = keys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableJson(obj[k])}`);
  return '{' + pairs.join(',') + '}';
}

/**
 * Produce the canonical leaf string for a single event.
 *
 * Fields are joined with NUL bytes in fixed order so the preimage is
 * unambiguous even if individual field values contain spaces or commas.
 */
export function canonicalLeaf(event: LeafInput): string {
  return [
    event.signalId,
    event.eventTimestamp.toISOString(),
    event.threadId,
    event.jiraId ?? '',
    event.eventType,
    stableJson(event.payload),
    event.ruleVersion,
    event.schemaVersion,
  ].join('\x00');
}

/**
 * Compute the next chain hash.
 * nextHash = SHA-256(prevHash + NUL + leaf)
 */
export function computeChainHash(prevHash: string, leaf: string): string {
  return createHash('sha256').update(prevHash + '\x00' + leaf).digest('hex');
}

export interface ChainVerifyResult {
  ok: boolean;
  /** Hash of the last verified row, or GENESIS_HASH if the list is empty. */
  root: string;
  /** ingest_seq of the first row whose stored merkle_hash does not match the recomputed value. */
  firstBadIngestSeq?: bigint;
}

/**
 * Verify the hash chain over a sequence of rows ordered by ingest_seq ASC.
 *
 * Recomputes each link from scratch using the same hash logic as append and
 * compares against the stored merkle_hash. Returns the chain root (final hash)
 * when the entire chain is intact.
 */
export function verifyPartitionChain(orderedRows: CanonicalEvent[]): ChainVerifyResult {
  if (orderedRows.length === 0) {
    return { ok: true, root: GENESIS_HASH };
  }

  let prevHash = GENESIS_HASH;

  for (const row of orderedRows) {
    if (row.merkleHash === null) {
      return { ok: false, root: prevHash, firstBadIngestSeq: row.ingestSeq };
    }
    const leaf = canonicalLeaf(row);
    const expected = computeChainHash(prevHash, leaf);
    if (row.merkleHash !== expected) {
      return { ok: false, root: prevHash, firstBadIngestSeq: row.ingestSeq };
    }
    prevHash = expected;
  }

  return { ok: true, root: prevHash };
}
