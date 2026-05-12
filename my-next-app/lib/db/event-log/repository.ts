import type { PrismaClient } from '@prisma/client';

import { prisma } from '@/lib/db/client';
import { filterEvaluableEvents } from '@/lib/evaluation/quarantine-eligibility';
import type { CanonicalEvent, EventType, NewEvent } from '@/lib/db/event-log/types';
import {
  GENESIS_HASH,
  canonicalLeaf,
  computeChainHash,
  verifyPartitionChain,
} from '@/lib/integrity/partition-chain';
import type { ChainVerifyResult } from '@/lib/integrity/partition-chain';
import { UUID_RE } from '@/lib/utils/uuid';

type EventLogRow = {
  ingest_seq: bigint;
  signal_id: string;
  event_timestamp: Date;
  thread_id: string;
  jira_id: string | null;
  event_type: string;
  payload: unknown;
  rule_version: string;
  schema_version: string;
  merkle_hash: string | null;
  ingested_at: Date;
};

const KNOWN_EVENT_TYPES = new Set<string>([
  'SlackSignalEvent',
  'JiraEvent',
  'SystemGeneratedEvent',
  'OverrideEvent',
  'ManualVerifyEvent',
  'ManualDismissEvent',
  'ManualReconcileEvent',
  'SignalAnchorLinkEvent',
]);

function mapRow(row: EventLogRow): CanonicalEvent {
  if (
    typeof row.payload !== 'object' ||
    row.payload === null ||
    Array.isArray(row.payload)
  ) {
    throw new Error(
      `[EventLog] Unexpected non-object JSONB payload for signal_id=${row.signal_id} (type=${Array.isArray(row.payload) ? 'array' : typeof row.payload})`,
    );
  }
  if (!KNOWN_EVENT_TYPES.has(row.event_type)) {
    console.warn(
      `[EventLog] Unknown event_type "${row.event_type}" for signal_id=${row.signal_id} — verify schema migration is complete`,
    );
  }
  return {
    ingestSeq: row.ingest_seq,
    signalId: row.signal_id,
    eventTimestamp: row.event_timestamp,
    threadId: row.thread_id,
    jiraId: row.jira_id,
    eventType: row.event_type as EventType,
    payload: row.payload as Record<string, unknown>,
    ruleVersion: row.rule_version,
    schemaVersion: row.schema_version,
    merkleHash: row.merkle_hash,
    ingestedAt: row.ingested_at,
  };
}

/** Append-only event log persistence. No update/delete surface. */
export class EventLogRepository {
  constructor(private readonly db: PrismaClient = prisma) {}

  /**
   * Append a canonical event row. Duplicate signal_id inserts no-op and return null.
   *
   * merkle_hash is computed transactionally:
   * 1. An advisory lock on hashtext(thread_id) serializes concurrent appends to
   *    the same thread partition (MVP approach; 32-bit hash has low collision risk
   *    across typical thread counts).
   * 2. The previous row's merkle_hash is fetched (GENESIS_HASH if none exists).
   * 3. nextHash = SHA-256(prevHash + NUL + canonicalLeaf) is set on the INSERT.
   * 4. On duplicate conflict, no hash update occurs — the chain does not move.
   */
  async append(event: NewEvent): Promise<CanonicalEvent | null> {
    // Normalise to lowercase before any hashing — Postgres ::uuid stores lowercase,
    // so canonicalLeaf must hash the same form that will be stored.
    const signalId = event.signalId.toLowerCase();
    if (!UUID_RE.test(signalId)) {
      throw new Error(
        `[EventLog] signalId must be a valid UUID, got: ${event.signalId}`,
      );
    }
    if (!event.threadId) {
      throw new Error('[EventLog] threadId must be non-empty');
    }

    const normalizedEvent: NewEvent = { ...event, signalId };

    let payloadJson: string;
    try {
      payloadJson = JSON.stringify(normalizedEvent.payload);
    } catch (e) {
      throw new Error(
        `[EventLog] payload for signal_id=${signalId} is not JSON-serializable: ${e}`,
      );
    }

    const leaf = canonicalLeaf(normalizedEvent);

    const rows = await this.db.$transaction(async (tx) => {
      // Serialize concurrent appends to the same thread via advisory lock.
      // 5 s lock_timeout prevents indefinite connection hold under thread contention.
      await tx.$executeRaw`SET LOCAL lock_timeout = '5000ms'`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${event.threadId})::bigint)`;

      const [prev] = await tx.$queryRaw<Array<{ merkle_hash: string }>>`
        SELECT merkle_hash FROM event_log
        WHERE thread_id = ${event.threadId} AND merkle_hash IS NOT NULL
        ORDER BY ingest_seq DESC
        LIMIT 1
      `;

      const prevHash = prev?.merkle_hash ?? GENESIS_HASH;
      const newHash = computeChainHash(prevHash, leaf);

      return tx.$queryRaw<EventLogRow[]>`
        INSERT INTO event_log (signal_id, event_timestamp, thread_id, jira_id, event_type, payload, rule_version, schema_version, merkle_hash)
        VALUES (
          ${normalizedEvent.signalId}::uuid,
          ${normalizedEvent.eventTimestamp},
          ${normalizedEvent.threadId},
          ${normalizedEvent.jiraId},
          ${normalizedEvent.eventType},
          ${payloadJson}::jsonb,
          ${normalizedEvent.ruleVersion},
          ${normalizedEvent.schemaVersion},
          ${newHash}
        )
        ON CONFLICT (signal_id) DO NOTHING
        RETURNING *
      `;
    });

    const row = rows[0];
    return row === undefined ? null : mapRow(row);
  }

  /**
   * @note DB sorts `signal_id ASC` using the database collation. In-memory code uses
   *   `localeCompare` via `compareEventsForEvaluationOrder`. These are equivalent only
   *   when `signal_id` is pure ASCII — all canonical UUIDs satisfy this constraint.
   *   Do not store non-UUID signal IDs without verifying collation equivalence.
   */
  async readByThread(threadId: string): Promise<CanonicalEvent[]> {
    if (!threadId) {
      throw new Error('[EventLog] threadId must be non-empty');
    }
    const rows = await this.db.event_log.findMany({
      where: { thread_id: threadId },
      orderBy: [{ event_timestamp: 'asc' }, { signal_id: 'asc' }],
    });

    return rows.map((row) => mapRow(row as unknown as EventLogRow));
  }

  /**
   * Same ordering as {@link readByThread}, minus quarantined Slack signals that have not yet
   * been released by a prior {@link SignalAnchorLinkEvent} in the thread stream.
   */
  async readEvaluableForThread(threadId: string): Promise<CanonicalEvent[]> {
    const ordered = await this.readByThread(threadId);
    return filterEvaluableEvents(ordered);
  }

  /**
   * Distinct thread ids, newest activity first (max `event_timestamp` per thread DESC).
   * Bounded scan for disposable inbox projection over the append-only log.
   */
  async listThreadIdsByRecentActivity(limit: number): Promise<string[]> {
    if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('[EventLog] listThreadIdsByRecentActivity: limit must be an integer 1–500');
    }
    const rows = await this.db.$queryRaw<Array<{ thread_id: string }>>`
      SELECT thread_id FROM event_log
      GROUP BY thread_id
      ORDER BY MAX(event_timestamp) DESC
      LIMIT ${limit}
    `;
    return rows.map((r) => r.thread_id);
  }

  async readBySignalId(signalId: string): Promise<CanonicalEvent | null> {
    if (!UUID_RE.test(signalId)) {
      throw new Error(`[EventLog] signalId must be a valid UUID, got: ${signalId}`);
    }
    const row = await this.db.event_log.findUnique({
      where: { signal_id: signalId },
    });
    return row === null ? null : mapRow(row as unknown as EventLogRow);
  }

  /** Read by primary key ingest_seq. */
  async readById(ingestSeq: bigint): Promise<CanonicalEvent | null> {
    const row = await this.db.event_log.findUnique({
      where: { ingest_seq: ingestSeq },
    });
    return row === null ? null : mapRow(row as unknown as EventLogRow);
  }

  /**
   * Read all rows for a thread ordered by ingest_seq ASC.
   * Use this for hash-chain traversal; use {@link readByThread} for event evaluation order.
   */
  async readByThreadBySeq(threadId: string): Promise<CanonicalEvent[]> {
    if (!threadId) {
      throw new Error('[EventLog] threadId must be non-empty');
    }
    const rows = await this.db.event_log.findMany({
      where: { thread_id: threadId },
      orderBy: [{ ingest_seq: 'asc' }],
    });
    return rows.map((row) => mapRow(row as unknown as EventLogRow));
  }

  /**
   * Verify the Merkle hash chain for a thread partition.
   * Reads rows in ingest_seq order and recomputes each link.
   */
  async verifyThreadIntegrity(threadId: string): Promise<ChainVerifyResult> {
    const rows = await this.readByThreadBySeq(threadId);
    return verifyPartitionChain(rows);
  }
}
