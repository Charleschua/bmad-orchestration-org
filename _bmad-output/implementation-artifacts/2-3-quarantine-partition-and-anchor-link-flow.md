# Story 2.3: Quarantine partition and anchor link flow

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a reconciliation operator,
I want unanchored Slack signals quarantined until linked,
so that evaluation never runs on incomplete context.

## Acceptance Criteria

1. **Given** a Slack signal lacking `jira_id` (no Jira key resolved at ingest), **when** it is ingested, **then** it is stored with an explicit quarantine marker (logical partition — same `event_log` table, no new columns) and **excluded** from evaluation-oriented reads until released by an anchor-link event.

2. **Given** a `SignalAnchorLinkEvent` (architecture: *Signal_Anchor_Link_Event*) that references `targetSignalId` + `jira_id`, **when** it is processed idempotently, **then** the targeted Slack signal becomes eligible for evaluation **without** mutating prior rows (append-only: link is a **new** event only).

3. **Given** a fixed ordered event sequence (same `event_timestamp`, `signal_id` ordering rules as the rest of the platform), **when** quarantine + link events are replayed, **then** eligibility outcomes match live ingestion (deterministic projection of the log).

## Tasks / Subtasks

- [x] Task 1 — Types and quarantine marker contract (AC: #1)
  - [x] Extend `EventType` in `my-next-app/lib/db/event-log/types.ts` with `'SignalAnchorLinkEvent'` (string stored in `event_type`).
  - [x] Define typed payload shapes in Dev Notes (below) for `SignalAnchorLinkEvent`: at minimum `targetSignalId` (UUID), `jiraId` (issue key).
  - [x] In `normalizeSlackWebhook`, when `jiraId === null`, set `payload.quarantine = { state: 'active', reason: 'no_jira_anchor' }` (or equivalent single canonical shape) so quarantine is not inferred only by absence of fields.

- [x] Task 2 — Ingest-time behavior (AC: #1)
  - [x] Ensure `ingestSlackFromHttp` / pipeline still appends one `SlackSignalEvent` per valid webhook; quarantine is represented on that row (marker in payload + `jira_id` null) — **no** `UPDATE` of historical rows.
  - [x] Document the evaluation exclusion rule explicitly: `SlackSignalEvent` with active quarantine **and** no releasing link event in the ordered prefix.

- [x] Task 3 — Eligibility / evaluation guard (AC: #1, #3)
  - [x] Add a **pure** module, e.g. `my-next-app/lib/evaluation/quarantine-eligibility.ts` (or under `lib/event-log/` if you prefer), exporting `isSlackSignalEvaluable(event, priorOrderedEvents): boolean` **or** build a small `resolveQuarantineState(threadEvents)` that returns a `Set` of releasable `signal_id`s after processing the log in order (`event_timestamp` ASC, `signal_id` ASC — same ordering as `EventLogRepository.readByThread`).
  - [x] Add `EventLogRepository.readEvaluableForThread(threadId)` **or** a dedicated query helper that returns rows intended for *evaluation* (filters out quarantined-unlinked Slack signals; still returns `SignalAnchorLinkEvent`, `JiraEvent`, etc., as appropriate). Prefer **one** clear API so Epic 3 does not re-implement filters.

- [x] Task 4 — Anchor link ingestion (AC: #2)
  - [x] Implement builder for `NewEvent` of type `SignalAnchorLinkEvent`: `signal_id` must be **deterministic** from stable inputs (reuse `deterministicSignalId` pattern from Story 2.2, e.g. namespace `'anchor-link-v1'` + `targetSignalId|jiraId`) so duplicate submissions no-op via existing `ON CONFLICT (signal_id) DO NOTHING`.
  - [x] **Mandatory:** load the target `SlackSignalEvent` by `signal_id` before append; copy its `thread_id` onto the link row. Reject if target missing or `event_type !== 'SlackSignalEvent'`. Do **not** trust client-supplied `threadId` without matching the stored row (prevents cross-thread links).
  - [x] Set row `jira_id` to the linked issue key; `rule_version` / `schema_version` aligned with ingest (`weve-ingest-1` / `1` or a dedicated anchor rule version if PRD requires — **stay consistent** with existing constants).
  - [x] Expose HTTP `POST` route, e.g. `my-next-app/app/api/ingest/anchor-link/route.ts` (`runtime = 'nodejs'`), with shared-secret header pattern mirroring Jira (`x-weve-jira-secret` or a new `ANCHOR_LINK_SECRET` / `x-weve-anchor-secret` documented in `.env.local.example`). Validate UUID + non-empty `jiraId`.

- [x] Task 5 — Tests (AC: #1–#3)
  - [x] Unit tests for eligibility: quarantined slack → not evaluable; after link in order → evaluable; wrong order does not release early.
  - [x] Integration tests (Postgres, `DATABASE_URL_TEST`): append slack without jira → evaluable read excludes signal; append link → includes signal; duplicate link → idempotent; **replay** test — build two code paths (or call helper twice on same fetched rows) to prove deterministic eligibility.
  - [x] Follow existing Jest layout: `tests/` mirrors concern; use `runInBand` / disconnect patterns from `pipeline.integration.test.ts`.

## Dev Notes

### Epic and requirements traceability

- **FR5:** Route unanchored signals into Quarantine; exclude from evaluation until `jira_id` attached via explicit anchor-link event. [Source: `_bmad-output/planning-artifacts/epics.md` — Story 2.3, FR inventory]
- **Architecture §7:** Quarantine is a **logical** partition of the same Event Log; rehydration via explicit `Signal_Anchor_Link_Event`; not a side store. [Source: `_bmad-output/planning-artifacts/architecture.md` §7]

### Hard constraints (from Story 2.1 — do not violate)

- **No new `event_log` columns.** Quarantine and link state must be expressed via existing columns (`event_type`, `jira_id`, JSONB `payload`) and new rows only.
- **Append-only:** `EventLogRepository` must not gain update/delete methods.
- **Ordering:** Evaluation ordering uses `event_timestamp` then `signal_id` — never `ingest_seq` for eligibility.

### Current code to READ before changing

| File | Why |
|------|-----|
| `my-next-app/lib/ingestion/slack/normalize.ts` | Sets `jiraId` from text regex; sets `payload.anchor`. |
| `my-next-app/lib/ingestion/pipeline.ts` | Slack append path; error/DLQ patterns. |
| `my-next-app/lib/ingestion/deterministic-id.ts` | Reuse for link event `signal_id`. |
| `my-next-app/lib/db/event-log/repository.ts` | `append`, `readByThread` ordering. |
| `my-next-app/lib/db/event-log/types.ts` | Extend `EventType`. |

### Suggested payload shapes (canonical)

```typescript
// On SlackSignalEvent when jiraId === null
payload.quarantine: { state: 'active'; reason: 'no_jira_anchor' }

// SignalAnchorLinkEvent
payload: {
  targetSignalId: string; // UUID of SlackSignalEvent row
  jiraId: string;         // e.g. WEVE-123
}
```

### Evaluation exclusion (normative)

Until released, a `SlackSignalEvent` row is **not** visible to “evaluable” reads if:

1. `jira_id` is null **and**
2. `payload.quarantine.state === 'active'` (or equivalent you document) **and**
3. No prior `SignalAnchorLinkEvent` in the thread-ordered stream with `payload.targetSignalId === this.signalId`.

After a valid link event, the original Slack row remains unchanged; eligibility comes from the **presence** of the link event in the ordered log (derived state).

### Previous story intelligence (2.2)

- Ingestion lives under `my-next-app/lib/ingestion/`; HTTP routes under `app/api/ingest/*`; use `EventLogRepository.append`.
- Deterministic UUID v8-style hashing for vendor ids; DLQ uses `SystemGeneratedEvent` — **do not** overload DLQ for quarantine (quarantine is not a failure).
- Integration tests truncate `event_log` only when `DATABASE_URL_TEST` is set; call `prisma.$disconnect()` in `afterAll`.
- Optional env guards: Slack signing / Jira secret — mirror for anchor-link endpoint.

### Git / repo context

Recent commits are sparse in this workspace; treat Story 2.2 file list as the **authoritative** pattern for ingestion stories (`implementation-artifacts/2-2-slack-and-jira-webhook-ingestion-and-normalization.md`).

### Latest stack notes

- Next.js App Router, Prisma, PostgreSQL, Jest — keep versions aligned with `my-next-app/package.json`; no new heavy dependencies without story amendment.

## Dev Agent Record

### Agent Model Used

Composer (Cursor agent)

### Debug Log References

### Completion Notes List

- Ultimate context engine analysis completed — comprehensive developer guide created for Story 2.3.
- **Implementation:** Added `SignalAnchorLinkEvent`, Slack `payload.quarantine` when `jira_id` null, pure `filterEvaluableEvents` / `slackNeedsQuarantineRelease`, `readEvaluableForThread` + `readBySignalId`, `buildAnchorLinkEvent` + `ingestAnchorLinkFromHttp` + `POST /api/ingest/anchor-link`, `ANCHOR_LINK_SECRET` / `x-weve-anchor-secret`. Evaluable stream uses a two-pass release set so a link row appended after the Slack row still releases that signal without mutating history.
- **Tests:** `tests/evaluation/quarantine-eligibility.unit.test.ts`, `tests/ingestion/quarantine.integration.test.ts`; Slack normalize unit test updated. Integration suite requires `DATABASE_URL_TEST` (see `jest-setup-env.ts`).

### File List

- `my-next-app/lib/db/event-log/types.ts`
- `my-next-app/lib/db/event-log/repository.ts`
- `my-next-app/lib/evaluation/quarantine-eligibility.ts`
- `my-next-app/lib/ingestion/anchor-link.ts`
- `my-next-app/lib/ingestion/errors.ts`
- `my-next-app/lib/ingestion/pipeline.ts`
- `my-next-app/lib/ingestion/slack/normalize.ts`
- `my-next-app/app/api/ingest/anchor-link/route.ts`
- `my-next-app/.env.local.example`
- `my-next-app/tests/evaluation/quarantine-eligibility.unit.test.ts`
- `my-next-app/tests/ingestion/quarantine.integration.test.ts`
- `my-next-app/tests/ingestion/slack.normalize.unit.test.ts`

### Review Findings

- [x] [Review][Decision] Multiple anchor-link events per Slack signal with different jiraIds — dismissed: multi-link is intentional; deterministic signal_id per targetSignalId|jiraId pair ensures idempotency per combo
- [x] [Review][Patch] Remove `state: 'inactive'` dead code from `slackNeedsQuarantineRelease` — removed; function now returns true for all SlackSignalEvent rows with null jiraId without exception branches [`lib/evaluation/quarantine-eligibility.ts`]
- [x] [Review][Patch] Make `ANCHOR_LINK_SECRET` mandatory — returns `{ status: 503, error: 'anchor_link_secret_not_configured' }` when unset and `NODE_ENV !== 'test'` [`lib/ingestion/pipeline.ts`]
- [x] [Review][Patch] **CRITICAL TYPO** `jiaId` — confirmed false positive: actual file had correct `jiraId` spelling; typo was in review prompt transcription only
- [x] [Review][Patch] `parseAnchorLinkBody` returns untrimmed jiraId — fixed to return `jiraId.trim()` [`lib/ingestion/anchor-link.ts`]
- [x] [Review][Patch] `buildAnchorLinkEvent` does not re-validate trimmed jiraId non-empty — added `ANCHOR_LINK_SHAPE` guard for `trimmed.length === 0` [`lib/ingestion/anchor-link.ts`]
- [x] [Review][Patch] `row.event_type as EventType` unchecked cast — added `KNOWN_EVENT_TYPES` set; `mapRow` warns on unknown values [`lib/db/event-log/repository.ts`]
- [x] [Review][Patch] No unit test for FR5 legacy-row case — replaced removed `state:inactive` test with FR5 test for `payload: {}` (absent quarantine field) [`tests/evaluation/quarantine-eligibility.unit.test.ts`]
- [x] [Review][Patch] `QuarantineEvent` in `EventType` union has no spec basis — removed from the union [`lib/db/event-log/types.ts`]
- [x] [Review][Patch] `JIRA_WEBHOOK_SECRET` missing from `.env.local.example` — restored with documentation comment [`my-next-app/.env.local.example`]
- [x] [Review][Defer] UUID regex `/^[0-9a-f]{8}...$/i` duplicated verbatim in `repository.ts` and `anchor-link.ts` — extract to shared utility; no bug today but future fixes will miss one copy — deferred, pre-existing
- [x] [Review][Defer] `as unknown as EventLogRow` double-cast defeats Prisma type safety throughout `repository.ts` — mixed `$queryRaw` + Prisma client models require this workaround; refactor when Prisma typed raw queries are adopted — deferred, pre-existing
- [x] [Review][Defer] `filterEvaluableEvents` partially re-implements `slackNeedsQuarantineRelease` guard conditions (`eventType`, `jiraId` null) before calling it — creates dual sources of truth; simplify when eligibility logic stabilises — deferred, pre-existing
- [x] [Review][Defer] `compareEventsForEvaluationOrder` exported and tested but never invoked in any production code path — ordering is delegated entirely to the DB; either wire it into an in-memory sort path or remove — deferred, pre-existing
- [x] [Review][Defer] `rawEvent: event` stored unredacted in every `SlackSignalEvent` payload — no size cap, no scrubbing; carries full Slack message text; data retention policy risk — deferred, established design decision from Story 2.2
- [x] [Review][Defer] `eventTimestamp: new Date()` in `ingestAnchorLinkFromHttp` is not injectable — cannot be controlled in tests without mocking system clock; blocks backfill scenarios — deferred, design concern
- [x] [Review][Defer] `new EventLogRepository()` instantiated per HTTP request with no documentation of intent — deferred, pre-existing pattern from Stories 2.1–2.2

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-10 | create-story | Initial story context from epics, architecture, and 2.1/2.2 implementation artifacts |
| 2026-05-10 | dev-story (Composer) | Quarantine marker, anchor-link ingest, evaluable reads, unit + integration tests |

## References

- [Source: `_bmad-output/planning-artifacts/epics.md` — Epic 2, Story 2.3]
- [Source: `_bmad-output/planning-artifacts/architecture.md` — §7 Quarantine System]
- [Source: `_bmad-output/implementation-artifacts/2-1-canonical-event-schema-and-postgresql-append-only-log.md` — schema constraints]
- [Source: `_bmad-output/implementation-artifacts/2-2-slack-and-jira-webhook-ingestion-and-normalization.md` — ingestion patterns]
