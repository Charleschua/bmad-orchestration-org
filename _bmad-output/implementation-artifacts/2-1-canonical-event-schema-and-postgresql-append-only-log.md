# Story 2.1: Canonical event schema and PostgreSQL append-only log

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a platform engineer,
I want canonical event rows persisted append-only per architecture,
so that evaluation and replay always share identical inputs.

## Acceptance Criteria

1. **Given** an empty database with migration tooling available, **when** migrations apply, **then** a table exists for immutable events including `signal_id`, `event_timestamp`, `thread_id`, nullable `jira_id`, `event_type`, JSONB `payload`, `rule_version`, `schema_version`, partition key fields, and monotonic ingest metadata — **AND** constraints forbid UPDATE/DELETE in the application layer via repository API — **AND** uniqueness on `signal_id` prevents duplicate commits.

2. **Given** sample fixture events, **when** inserted twice with the same `signal_id`, **then** the second insert is rejected or no-ops deterministically without partial state corruption.

## Tasks / Subtasks

- [x] Task 1 — Install DB dependencies and configure Prisma (AC: #1)
  - [x] Install `prisma`, `@prisma/client` as dependencies; add `DATABASE_URL` to `.env.local.example`
  - [x] Run `npx prisma init --datasource-provider postgresql` inside `my-next-app/`
  - [x] Create `my-next-app/lib/db/client.ts` — singleton Prisma client (see Dev Notes pattern)

- [x] Task 2 — Write event_log migration (AC: #1)
  - [x] Create the migration SQL under `my-next-app/prisma/migrations/` via `prisma migrate dev --name create_event_log`
  - [x] Ensure all required columns match the architecture schema (see Dev Notes column list — no deviations)
  - [x] Add `UNIQUE (signal_id)` constraint
  - [x] Add `ingest_seq BIGSERIAL` as monotonic ingest metadata
  - [x] Add `partition_key TEXT GENERATED ALWAYS AS (thread_id) STORED` or use `thread_id` directly as partition column — do NOT add a separate field; `thread_id` IS the partition key per architecture

- [x] Task 3 — Implement EventLogRepository with append-only enforcement (AC: #1, #2)
  - [x] Create `my-next-app/lib/db/event-log/types.ts` — TypeScript enum/union for `EventType` and `CanonicalEvent` interface (see Dev Notes)
  - [x] Create `my-next-app/lib/db/event-log/repository.ts` — expose ONLY `append()` and `readByThread()` / `readById()`; NO update or delete methods on the class
  - [x] `append()` must use `INSERT ... ON CONFLICT (signal_id) DO NOTHING` — returns the stored event or null if duplicate (idempotent no-op, never throws on duplicate)
  - [x] `append()` must never accept `ingest_seq` or `merkle_hash` as caller inputs — these are system-assigned only
  - [x] Do NOT wrap `append()` calls in try/catch to swallow constraint violations silently — let duplicate detection be explicit via `DO NOTHING` + returned row count

- [x] Task 4 — Write integration tests for schema and idempotency (AC: #1, #2)
  - [x] Create `my-next-app/tests/event-log/repository.integration.test.ts` (or `.spec.ts` if Jest is configured)
  - [x] Test: insert a fixture event → row exists with all required columns populated
  - [x] Test: insert same `signal_id` twice → second call returns null / affected rows = 0, DB has exactly 1 row
  - [x] Test: verify `ingest_seq` is monotonically increasing across sequential inserts of different `signal_id`s
  - [x] Tests must use a real test PostgreSQL database (no mocking the DB layer for integration tests); use env var `DATABASE_URL_TEST` to isolate

## Dev Notes

### Architecture constraints (MUST follow — no deviations)

These rules come directly from architecture.md and PRD. Breaking any of them violates the forensic fidelity guarantee.

- **Append-only is not optional.** The repository class must expose zero update/delete methods. If future stories need tombstone or archive records, they append new override events — they never mutate past rows.
- **Ordering is evaluation-based, not ingestion-based.** `event_timestamp` is source-of-truth time (from Slack/Jira). `ingest_seq` is monotonic ingestion metadata for audit — it is NEVER used for evaluation ordering.
- **signal_id is the global idempotency key.** Uniqueness is enforced at the DB constraint level AND at the repository `INSERT ... ON CONFLICT` level. Both must be present.
- **thread_id is the partition key.** It is required on every row. All evaluation is partitioned by `thread_id`. No cross-thread computation in the event log layer.
- **JSONB payload stores raw + enriched metadata.** The schema must not attempt to normalize fields out of the payload into separate columns — that defeats the purpose of the append-only log and breaks replay parity.
- **merkle_hash** is a placeholder column in this story — store as `TEXT NULL`. Computation is implemented in Story 2.4. Do not implement hashing here.
- **rule_version and schema_version** are string identifiers (e.g., `"v1"`, `"1"`) — store as `TEXT NOT NULL`.

### Exact PostgreSQL column specification

```sql
CREATE TABLE event_log (
  ingest_seq      BIGSERIAL       PRIMARY KEY,
  signal_id       UUID            NOT NULL,
  event_timestamp TIMESTAMPTZ     NOT NULL,
  thread_id       TEXT            NOT NULL,
  jira_id         TEXT,
  event_type      TEXT            NOT NULL,
  payload         JSONB           NOT NULL,
  rule_version    TEXT            NOT NULL,
  schema_version  TEXT            NOT NULL,
  merkle_hash     TEXT,
  ingested_at     TIMESTAMPTZ     NOT NULL DEFAULT now(),
  CONSTRAINT uq_signal_id UNIQUE (signal_id)
);

CREATE INDEX idx_event_log_thread_id        ON event_log (thread_id);
CREATE INDEX idx_event_log_event_timestamp  ON event_log (event_timestamp);
```

**Do not add extra columns.** Do not rename columns. Downstream stories (2.2–2.4, 3.x) will query this table by name.

### event_type values (from PRD §2 and architecture §2)

```typescript
export type EventType =
  | 'SlackSignalEvent'
  | 'JiraEvent'
  | 'SystemGeneratedEvent'  // AnchorLink, Override, Rehydration, DLQRecovery
  | 'OverrideEvent'
  | 'QuarantineEvent';
```

Store as the string value — no DB enum. This keeps schema migration cost zero when new event types are added.

### TypeScript interface for CanonicalEvent

```typescript
export interface CanonicalEvent {
  ingestSeq: bigint;       // system-assigned, never passed by caller
  signalId: string;        // UUID string
  eventTimestamp: Date;
  threadId: string;
  jiraId: string | null;
  eventType: EventType;
  payload: Record<string, unknown>;
  ruleVersion: string;
  schemaVersion: string;
  merkleHash: string | null;
  ingestedAt: Date;
}

export type NewEvent = Omit<CanonicalEvent, 'ingestSeq' | 'ingestedAt' | 'merkleHash'>;
```

### Prisma client singleton pattern (Next.js)

```typescript
// lib/db/client.ts
import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({ log: process.env.NODE_ENV === 'development' ? ['query'] : [] });

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
```

This prevents connection pool exhaustion in Next.js hot-reload cycles. Do not instantiate `new PrismaClient()` directly in repository files.

### Repository append() contract

```typescript
// Returns the stored event row if inserted, null if signal_id already exists (idempotent)
async append(event: NewEvent): Promise<CanonicalEvent | null>
```

Use raw SQL for the insert to get `ON CONFLICT DO NOTHING RETURNING *` semantics, which Prisma's generated client does not expose natively:

```typescript
const rows = await prisma.$queryRaw<CanonicalEvent[]>`
  INSERT INTO event_log (signal_id, event_timestamp, thread_id, jira_id, event_type, payload, rule_version, schema_version)
  VALUES (${event.signalId}::uuid, ${event.eventTimestamp}, ${event.threadId}, ${event.jiraId},
          ${event.eventType}, ${event.payload}::jsonb, ${event.ruleVersion}, ${event.schemaVersion})
  ON CONFLICT (signal_id) DO NOTHING
  RETURNING *
`;
return rows[0] ?? null;
```

### Project structure for this story

All new files live inside `my-next-app/`:

```
my-next-app/
  prisma/
    schema.prisma           # Prisma schema (datasource + raw SQL migration mode)
    migrations/
      <timestamp>_create_event_log/
        migration.sql
  lib/
    db/
      client.ts             # Prisma singleton
      event-log/
        types.ts            # EventType, CanonicalEvent, NewEvent
        repository.ts       # EventLogRepository class
  tests/
    event-log/
      repository.integration.test.ts
  .env.local.example        # Add DATABASE_URL=postgresql://... DATABASE_URL_TEST=...
```

Do NOT put DB code in `app/` (Next.js App Router pages). The `lib/db/` module is a pure server-side library.

### Testing setup for integration tests

The project has no test runner configured yet. Use **Jest** with `ts-jest`:

```bash
npm install --save-dev jest @types/jest ts-jest
```

Add to `package.json` scripts:
```json
"test:integration": "jest --testPathPattern=integration"
```

Each test must:
1. Use `DATABASE_URL_TEST` (not `DATABASE_URL`) to avoid corrupting dev data
2. Run `TRUNCATE event_log CASCADE` before each test (via `beforeEach`)
3. Not mock `prisma` — these are integration tests against a real schema

### Key anti-patterns to avoid

- **Do NOT add Drizzle, Sequelize, or a second ORM.** Prisma only.
- **Do NOT create separate tables for Quarantine.** Quarantine is a logical partition flag (added in Story 2.3). This story only creates `event_log`.
- **Do NOT implement confidence scoring or merkle hashing.** Those are Stories 2.4 and 3.2.
- **Do NOT add Next.js API routes.** This story is infrastructure-only. API routes come in Story 2.2.
- **Do NOT put `prisma generate` in the migration.** Run it separately after schema changes.

### References

- [Source: `_bmad-output/planning-artifacts/architecture.md` §2 — Event Log schema and constraints]
- [Source: `_bmad-output/planning-artifacts/architecture.md` §10 — Integrity Model (merkle_hash placeholder)]
- [Source: `_bmad-output/planning-artifacts/prd.md` §2 — Event types]
- [Source: `_bmad-output/planning-artifacts/epics.md` — Story 2.1 AC]
- [Source: `my-next-app/package.json` — Next.js 16.2.4, React 19, TypeScript — Prisma 7 + PostgreSQL driver adapter]

## Dev Agent Record

### Agent Model Used

Composer (Cursor agent)

### Debug Log References

### Completion Notes List

- Implemented `event_log` via Prisma migrate; `ingest_seq` BIGSERIAL PK, UNIQUE `signal_id`, indexes on `thread_id` and `event_timestamp`.
- Prisma **7.x** requires `@prisma/adapter-pg` + `pg` in `lib/db/client.ts` (constructor adapter); `DATABASE_URL` drives both CLI migrate and runtime client.
- `EventLogRepository`: `append()` uses raw `INSERT ... ON CONFLICT (signal_id) DO NOTHING RETURNING *`; only `append`, `readByThread`, `readById` exposed (no mutations).
- Integration tests: Jest + ts-jest + `DATABASE_URL_TEST`, `TRUNCATE ... RESTART IDENTITY` between cases; local Postgres via `docker-compose.yml` on port **5433**.
- Commands: `DATABASE_URL_TEST=... npm run test:integration` from `my-next-app/`; `docker compose up -d` before first migrate.

### File List

- `my-next-app/package.json`
- `my-next-app/docker-compose.yml`
- `my-next-app/prisma/schema.prisma`
- `my-next-app/prisma.config.ts`
- `my-next-app/prisma/migrations/20260510121801_create_event_log/migration.sql`
- `my-next-app/lib/db/client.ts`
- `my-next-app/lib/db/event-log/types.ts`
- `my-next-app/lib/db/event-log/repository.ts`
- `my-next-app/tests/jest-setup-env.ts`
- `my-next-app/tests/event-log/repository.integration.test.ts`
- `my-next-app/jest.config.cjs`
- `my-next-app/.env.local.example`
- `my-next-app/.gitignore`

### Review Findings

- [x] [Review][Decision] `PrismaPg({ connectionString })` — verified correct per `@prisma/adapter-pg@7.8.0` types; constructor accepts `pg.Pool | pg.PoolConfig | string` — dismissed
- [x] [Review][Patch] `client.ts` throws at module-load if `DATABASE_URL` is unset; moved DATABASE_URL check inside `createPrismaClient()` so it only fires at connection time [`lib/db/client.ts`]
- [x] [Review][Patch] `DATABASE_URL_TEST` in `.env.local.example` identical to `DATABASE_URL`; added dedicated `postgres-test` service on port 5434 with `weve_test` DB; `jest-setup-env.ts` now hard-fails when `DATABASE_URL_TEST` is unset [`docker-compose.yml` + `.env.local.example` + `tests/jest-setup-env.ts`]
- [x] [Review][Patch] `mapRow` coerces JSONB array payloads silently to `{}` — changed to throw with diagnostic message [`lib/db/event-log/repository.ts:mapRow`]
- [x] [Review][Patch] `expect(stored!.ingestSeq).toBe(1n)` hardcoded sequence — changed to `expect(stored!.ingestSeq > 0n).toBe(true)` [`tests/event-log/repository.integration.test.ts`]
- [x] [Review][Patch] No UUID validation on `event.signalId` — added `UUID_RE` guard in `append()` that throws with clear message [`lib/db/event-log/repository.ts:append`]
- [x] [Review][Patch] `afterAll(() => prisma.$disconnect())` disconnects shared singleton — removed; let process exit clean up connections [`tests/event-log/repository.integration.test.ts`]
- [x] [Review][Patch] `readByThread`/`readById` manually reconstructed `EventLogRow` from Prisma results — replaced with direct `row as unknown as EventLogRow` cast [`lib/db/event-log/repository.ts`]
- [x] [Review][Patch] `jest.config.cjs` embedded inline tsconfig — extracted to `tsconfig.jest.json` extending project tsconfig with `module: commonjs` override [`my-next-app/jest.config.cjs` + `my-next-app/tsconfig.jest.json`]
- [x] [Review][Patch] `JSON.stringify(event.payload)` unguarded on circular refs — wrapped in try/catch with descriptive error [`lib/db/event-log/repository.ts:append`]
- [x] [Review][Patch] `readByThread('')` empty string returns all blank-thread rows — added empty guard in both `append()` and `readByThread()` [`lib/db/event-log/repository.ts`]
- [x] [Review][Defer] No connection pool limits or timeouts on the Prisma adapter [`lib/db/client.ts`] — deferred, out of scope for this story
- [x] [Review][Defer] `readByThread` has no pagination — unbounded memory for large threads [`lib/db/event-log/repository.ts:67`] — deferred, out of scope
- [x] [Review][Defer] `event_type` TEXT with no DB CHECK constraint — deferred, spec explicitly prohibits DB enum; runtime type validation deferred to ingestion layer
- [x] [Review][Defer] Mixed `$queryRaw` + Prisma ORM access in same repository — deferred, intentional per story spec design
- [x] [Review][Defer] `append()` null return ambiguous between "duplicate" and "write failure" — deferred, acceptable per spec's no-op contract
- [x] [Review][Defer] Docker-compose plaintext credentials — deferred, intentional for local dev convenience

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-10 | dev-story (Composer) | Event log schema, Prisma+pg adapter client, append-only repository, Jest integration tests, docker-compose Postgres |
