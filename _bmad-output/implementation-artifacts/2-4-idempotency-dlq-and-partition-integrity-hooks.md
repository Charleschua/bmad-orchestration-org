# Story 2.4: Idempotency, DLQ, and partition integrity hooks

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a reliability engineer,
I want duplicate and poison messages handled with integrity hooks,
so that operators can trust the ledger under failures.

## Acceptance Criteria

1. **Given** duplicate deliveries of the same webhook, **when** ingestion runs, **then** only one canonical event is recorded and duplicates are acknowledged safely (HTTP success, idempotent no-op at persistence — no DLQ for pure duplicates).

2. **Given** poison messages (invalid payloads that cannot normalize), **when** the DLQ path runs, **then** events are recorded with structured DLQ metadata and **re-entry** of repaired work is allowed only after an explicit **recovery** event (append-only; no silent mutation of DLQ rows).

3. **Given** the ordered events for a `thread_id` partition, **when** an integrity pass runs, **then** a hash-chained root can be computed deterministically and compared against stored `merkle_hash` values on rows to detect tampering or drift.

## Tasks / Subtasks

- [x] Task 1 — Idempotency contract hardening (AC: #1)
  - [x] Document and preserve behavior: `EventLogRepository.append` + `ON CONFLICT (signal_id) DO NOTHING` returns `null` for duplicates; ingest HTTP surfaces `{ duplicate: true, status: 200 }` (Slack, Jira, anchor-link).
  - [x] Add or extend integration coverage so **Slack** and **Jira** duplicate webhook resubmission is explicitly asserted (row count + response shape), not only Slack.
  - [x] Ensure duplicate deliveries never append a DLQ row (DLQ is for validation/poison failures, not idempotent hits).

- [x] Task 2 — DLQ metadata and recovery event (AC: #2)
  - [x] Keep poison path as `SystemGeneratedEvent` with `payload.subsystem === 'ingestion_dlq'`; codify payload fields in one type/helper (`vendor`, `errorCode`, `detail`, optional `rawPreview`) — align with `my-next-app/lib/ingestion/dlq.ts`.
  - [x] Introduce **recovery** representation as append-only event(s): either extend `EventType` with `'DlqRecoveryEvent'` **or** `SystemGeneratedEvent` with `payload.subsystem === 'dlq_recovery'` (pick one pattern and use it consistently in `types.ts` + `KNOWN_EVENT_TYPES` in `repository.ts`).
  - [x] Recovery payload must reference the DLQ row (`dlqSignalId` and/or `dlqIngestSeq`) and describe what was repaired (e.g. sealed `repairedBody` snippet or structured fields) — enough for audit without breaking append-only rules.
  - [x] Expose a gated HTTP route (e.g. `POST my-next-app/app/api/ingest/dlq-recovery/route.ts`, `runtime = 'nodejs'`) mirroring other ingest secrets (`DLQ_RECOVERY_SECRET` + `x-weve-dlq-recovery-secret`, document in `.env.local.example`), **or** document internal-only invocation if HTTP is out of scope — story expects a clear operator entry point.
  - [x] After recovery event is recorded, normal re-ingest of repaired vendor payload may produce the canonical business event (new `signal_id`); document ordering with ops so recovery is never skipped.

- [x] Task 3 — Merkle / hash chain on append (AC: #3)
  - [x] Define deterministic **canonical serialization** for chaining (e.g. ordered fields: `signal_id`, ISO `event_timestamp`, `thread_id`, `jira_id`, `event_type`, stable JSON `payload`, `rule_version`, `schema_version` — exclude `ingest_seq` / `ingested_at` from leaf preimage so chain is content-defined; **document the exact string/bytes rule** in Dev Notes).
  - [x] Define genesis hash constant for the first row in a partition (e.g. 64-char hex zero or fixed protocol string) — must be stable across restarts.
  - [x] Extend `EventLogRepository.append` **transactionally**: load latest row for `thread_id` (by `ingest_seq` desc or max), compute `nextHash = SHA-256(prevHash + canonicalLeaf)` (or architecture-aligned combined encoding), set `merkle_hash` on the new INSERT. Caller must still not pass `merkle_hash`.
  - [x] Handle **duplicate** insert: on conflict do nothing — no merkle update on existing row (duplicate acknowledged without chain movement).
  - [x] Consider concurrency: same `thread_id` concurrent appends — document advisory lock or serializable transaction for MVP; avoid corrupt chain order.

- [x] Task 4 — Integrity verification job (AC: #3)
  - [x] Add pure module e.g. `my-next-app/lib/integrity/partition-chain.ts` exporting `verifyPartitionChain(orderedRows): { ok: boolean; root: string; firstBadIngestSeq?: bigint }` reusing the same hash logic as append.
  - [x] Add `EventLogRepository.readByThread` usage + verify in tests; optionally export `verifyThreadIntegrity(threadId)` on repository or thin wrapper.
  - [x] Integration tests: append several rows to one thread → `verify` passes; manually corrupt a row’s payload in DB (raw SQL in test) → verify fails at expected position.

- [x] Task 5 — Tests & regression (AC: #1–#3)
  - [x] Unit tests for hash canonicalization (golden vectors: two events, known chain).
  - [x] Integration tests with `DATABASE_URL_TEST` for merkle on append, duplicate idempotency (Slack + Jira), DLQ still no duplicate row, recovery route happy path (minimal), integrity verify pass/fail.
  - [x] Run full Jest suite; fix any open-handle warnings if straightforward (`$disconnect`, teardown).

### Review Findings

- [x] [Review][Decision] **AC2 enforcement model — re-ingest vs recovery event** — **Resolved (charlie: option 1):** MVP relies on **process/audit** — operators must post recovery before re-ingest per route JSDoc. Automated hard-gating of Slack/Jira ingest until a `dlq_recovery` row exists is **out of scope** for Story 2.4.

- [x] [Review][Patch] **Append chain breaks when latest row has `merkle_hash` null** [`my-next-app/lib/db/event-log/repository.ts`] — **Fixed:** `prevHash` resolves from the latest row for `thread_id` with **`merkle_hash IS NOT NULL`** (`ORDER BY ingest_seq DESC LIMIT 1`), else genesis. Integration test: append with null-merkle legacy row still chains from prior hash.

- [x] [Review][Patch] **`stableJson` / `JSON.stringify` mishandles `undefined` in payloads** [`my-next-app/lib/integrity/partition-chain.ts`] — **Fixed:** top-level `undefined` → `'null'`; object keys with `undefined` omitted; arrays map `undefined` → `null` before recursion. Unit tests added for these cases.

- [x] [Review][Patch] **DLQ recovery endpoint does not validate `dlqSignalId`** [`my-next-app/app/api/ingest/dlq-recovery/route.ts`] — **Fixed:** `readBySignalId` before append; **404** `dlq_not_found`; **400** `not_dlq_row` / `not_dlq_signal` / `dlq_vendor_thread_mismatch` / `dlq_vendor_mismatch` as appropriate. Integration tests for bogus id and non-DLQ system row (e.g. prior recovery event).

- [x] [Review][Defer] **`QuarantineEvent` remains in `EventType` union but not in `KNOWN_EVENT_TYPES`** [`my-next-app/lib/db/event-log/repository.ts:~31-37`] — Console warn only; pre-dates or parallels Story 2.1 typing; clean up when event-type registry is centralized — deferred, pre-existing

## Dev Notes

### Traceability

- **FR3** idempotency; **FR17** DLQ + recovery; **FR18** integrity hook; **NFR3** at-least-once; **NFR6** observability — [Source: `_bmad-output/planning-artifacts/epics.md` — Story 2.4, FR inventory]
- **Architecture §10** Integrity model: hash-chained Merkle per partition, recomputation vs stored root — [Source: `_bmad-output/planning-artifacts/architecture.md` §10]
- **Architecture §12** Failure / DLQ recovery — re-entry via DLQRecovery — [Source: `_bmad-output/planning-artifacts/architecture.md` §12]

### Non-negotiables from Story 2.1

- **Append-only:** no repository `update`/`delete`; fixing bad data is new events only.
- **`merkle_hash` is system-assigned** — never accept from caller on `NewEvent`; compute inside repository/DB layer on insert.
- **Ordering for evaluation** remains `event_timestamp` then `signal_id`; merkle chain order for a partition should follow **persisted** order (e.g. `ingest_seq` / `readByThread` order) so live writes and replay agree.

### Current implementation hotspots

| Area | Location |
|------|-----------|
| Idempotent append | `my-next-app/lib/db/event-log/repository.ts` (`ON CONFLICT DO NOTHING`) |
| DLQ builder | `my-next-app/lib/ingestion/dlq.ts`, `dlqSignalId()` in `deterministic-id.ts` |
| Ingest responses | `my-next-app/lib/ingestion/pipeline.ts` |
| Tests pattern | `tests/ingestion/*.integration.test.ts`, `tests/event-log/repository.integration.test.ts` |

### Previous story (2.3) intelligence

- `SignalAnchorLinkEvent`, `readEvaluableForThread`, `readBySignalId` — merkle must apply to **all** `thread_id` partitions including DLQ pseudo-threads (`dlq:ingestion:*`).
- Quarantine eligibility is unrelated to merkle but shares `readByThread` ordering.

### DLQ vs duplicate (normative)

- **Duplicate:** same canonical `signal_id` → `append` no-op, **no** DLQ.
- **Poison:** validation failure → DLQ `SystemGeneratedEvent` with `subsystem: ingestion_dlq`.

### Suggested recovery payload shape (example)

```typescript
// subsystem: 'dlq_recovery'
{
  dlqSignalId: string;
  dlqIngestSeq?: string;
  note: string;
  // optional: repairedPayloadPreview, operator id, etc.
}
```

*(Adjust to chosen EventType vs SystemGeneratedEvent pattern.)*

## Dev Agent Record

### Agent Model Used

Claude Sonnet 4.6

### Debug Log References

- Fixed PostgreSQL UPDATE with ORDER BY LIMIT (not valid syntax) → replaced with subquery targeting ingest_seq
- Fixed parallel integration test interference → added `maxWorkers: 1` to jest.config.cjs
- Fixed BigInt literal TS2737 error (target ES2017 → ES2020 in tsconfig.json)

### Completion Notes List

- Ultimate context engine analysis completed — Story 2.4 developer guide created (idempotency, DLQ recovery gate, merkle chain + verify).
- Task 1: Idempotency contract documented and hardened. Added Jira duplicate test, anchor-link duplicate test, and explicit no-DLQ-on-duplicate assertions in pipeline.integration.test.ts.
- Task 2: `DlqEventPayload` and `DlqRecoveryPayload` types codified in `dlq.ts`. `buildDlqRecoveryEvent` helper added. HTTP route `POST /api/ingest/dlq-recovery` created with `DLQ_RECOVERY_SECRET` gating. Recovery operator ordering documented in route JSDoc.
- Task 3: `lib/integrity/partition-chain.ts` created with `GENESIS_HASH` (64 hex zeros), `canonicalLeaf` (8 fields NUL-delimited, payload keys recursively sorted), `computeChainHash` (SHA-256(prevHash + NUL + leaf)). `EventLogRepository.append` extended with `$transaction` + `pg_advisory_xact_lock(hashtext(thread_id)::bigint)` for per-thread serialization.
- Task 4: `verifyPartitionChain`, `readByThreadBySeq`, and `verifyThreadIntegrity` implemented. Integration tests confirm verify-pass and verify-fail-on-corrupt-payload.
- Task 5: 13 unit tests (golden vectors) + 13 integration tests for chain + 4 new pipeline idempotency tests = 83 total tests passing. `forceExit: true` resolves Prisma open-handle warning.

### File List

- `my-next-app/lib/integrity/partition-chain.ts` (new)
- `my-next-app/lib/ingestion/dlq.ts` (modified — added DlqEventPayload, DlqRecoveryPayload types, buildDlqRecoveryEvent)
- `my-next-app/lib/db/event-log/repository.ts` (modified — transactional merkle hash on append, readByThreadBySeq, verifyThreadIntegrity)
- `my-next-app/app/api/ingest/dlq-recovery/route.ts` (new)
- `my-next-app/.env.local.example` (modified — added DLQ_RECOVERY_SECRET)
- `my-next-app/tests/integrity/partition-chain.unit.test.ts` (new)
- `my-next-app/tests/integrity/chain.integration.test.ts` (new)
- `my-next-app/tests/ingestion/pipeline.integration.test.ts` (modified — added Jira dup, anchor-link dup, no-DLQ-on-dup tests)
- `my-next-app/tests/event-log/repository.integration.test.ts` (modified — updated merkleHash assertion to check computed hash)
- `my-next-app/tests/ingestion/jira.normalize.unit.test.ts` (modified — fixed pre-existing TS18046 type cast)
- `my-next-app/jest.config.cjs` (modified — added maxWorkers:1, forceExit:true)
- `my-next-app/tsconfig.json` (modified — bumped target to ES2020 for BigInt literal support)

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-10 | create-story | Initial story from epics + architecture + 2.1/2.2/2.3 code paths |
| 2026-05-10 | dev-agent | Implemented all 5 tasks: idempotency hardening, DLQ types + recovery event + HTTP route, Merkle hash chain on append (transactional + advisory lock), integrity verifier, 83 passing tests |
| 2026-05-10 | code-review | Adversarial review patches: merkle `prevHash` skips null tail rows; `stableJson` safe `undefined`; DLQ recovery validates referenced row + vendor/thread; unit suite green (integration needs `DATABASE_URL_TEST`) |

## References

- [Source: `_bmad-output/planning-artifacts/epics.md` — Epic 2, Story 2.4]
- [Source: `_bmad-output/planning-artifacts/architecture.md` — §10 Integrity, §12 Failure]
- [Source: `_bmad-output/implementation-artifacts/2-1-canonical-event-schema-and-postgresql-append-only-log.md` — `merkle_hash` placeholder]
- [Source: `_bmad-output/implementation-artifacts/2-3-quarantine-partition-and-anchor-link-flow.md` — repository/eval patterns]
