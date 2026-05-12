# Story 2.2: Slack and Jira webhook ingestion and normalization

Status: done

## Story

As an integration engineer,
I want webhook payloads normalized into canonical events,
So that downstream evaluation never couples to vendor JSON shapes.

## Acceptance Criteria

1. **Given** raw Slack webhook JSON fixtures representative of threaded messages linked to tickets, **when** ingestion runs, **then** SlackSignalEvent records are emitted with thread_id, timestamps, payload capture, and anchor metadata when present.

2. **Given** raw Jira webhook fixtures for issue updates, **when** ingestion runs, **then** JiraEvent records capture issue key, field snapshots needed for evaluation, and timestamps aligned with architecture ordering rules.

3. **Given** malformed payloads, **when** ingestion validates, **then** events are rejected into DLQ with structured error codes without throwing away prior good events.

## Tasks / Subtasks

- [x] Task 1 — Ingestion types, deterministic signal IDs, DLQ helper (AC: #3)
  - [x] `lib/ingestion/constants.ts`, `errors.ts`, `deterministic-id.ts`, `dlq.ts`

- [x] Task 2 — Slack + Jira normalizers (AC: #1, #2)
  - [x] `lib/ingestion/slack/normalize.ts`, `lib/ingestion/jira/normalize.ts`

- [x] Task 3 — Pipeline + HTTP routes (AC: #1–#3)
  - [x] `lib/ingestion/pipeline.ts`
  - [x] `app/api/ingest/slack/route.ts`, `app/api/ingest/jira/route.ts` (`runtime = 'nodejs'`)

- [x] Task 4 — Tests (unit + integration)
  - [x] `tests/ingestion/*.unit.test.ts`, Jest `projects` for unit vs integration
  - [x] `tests/ingestion/pipeline.integration.test.ts` using `DATABASE_URL_TEST`

## Dev Notes

- Canonical rows: use existing `event_log` + `EventLogRepository.append`; DLQ rows use `event_type: SystemGeneratedEvent` with payload `{ subsystem: 'ingestion_dlq', ... }` until Story 2.4 formalizes DLQ partition.
- `signal_id`: deterministic UUID from vendor idempotency key (SHA-256 → RFC variant bits); DLQ uses `randomUUID`.
- `rule_version` / `schema_version`: `weve-ingest-1` / `1`.
- Optional env `SLACK_SIGNING_SECRET`: verify Slack signature when set. Optional `JIRA_WEBHOOK_SECRET`: require `x-weve-jira-secret` header when set.

## Dev Agent Record

### Agent Model Used

Composer (Cursor agent)

### Debug Log References

### Completion Notes List

- Added Slack + Jira normalizers, deterministic `signal_id`, optional Slack signing + Jira shared-secret guards in `pipeline.ts`.
- HTTP: `POST /api/ingest/slack`, `POST /api/ingest/jira` (Node runtime); invalid JSON or validation failures append `SystemGeneratedEvent` DLQ rows (`subsystem: ingestion_dlq`, `errorCode` enum) without blocking valid rows in other requests.
- Jest: `projects` split unit vs integration; `npm test` uses `--runInBand` to avoid Postgres races; `forceExit` avoids Prisma/pg pool hang in CI.

### File List

- `my-next-app/lib/ingestion/constants.ts`
- `my-next-app/lib/ingestion/errors.ts`
- `my-next-app/lib/ingestion/deterministic-id.ts`
- `my-next-app/lib/ingestion/dlq.ts`
- `my-next-app/lib/ingestion/pipeline.ts`
- `my-next-app/lib/ingestion/slack/normalize.ts`
- `my-next-app/lib/ingestion/slack/verify.ts`
- `my-next-app/lib/ingestion/jira/normalize.ts`
- `my-next-app/app/api/ingest/slack/route.ts`
- `my-next-app/app/api/ingest/jira/route.ts`
- `my-next-app/tests/ingestion/slack.normalize.unit.test.ts`
- `my-next-app/tests/ingestion/jira.normalize.unit.test.ts`
- `my-next-app/tests/ingestion/pipeline.integration.test.ts`
- `my-next-app/jest.config.cjs`
- `my-next-app/package.json`
- `my-next-app/.env.local.example`

### Review Findings

- [x] [Review][Decision] DLQ non-idempotency by design — dismissed: random DLQ UUIDs are intentional for full retry audit trail
- [x] [Review][Patch] Handle Slack `url_verification` challenge before normalization — detect `type === 'url_verification'` in pipeline and return `{ challenge }` response; without this the endpoint can never be registered in Slack [`lib/ingestion/pipeline.ts`, `lib/ingestion/slack/normalize.ts`]
- [x] [Review][Decision] `issue.key` format validation — dismissed: trust Jira to send valid keys; defensive format check is overhead
- [x] [Review][Patch] Auth bypass when `SLACK_SIGNING_SECRET` or `JIRA_WEBHOOK_SECRET` is empty string — `if (secret)` already handles empty string (falsy); added inline comment to make opt-in behaviour explicit [`lib/ingestion/pipeline.ts`]
- [x] [Review][Patch] `IngestionValidationError instanceof` check may fail under ES5 transpilation — added `Object.setPrototypeOf(this, new.target.prototype)` to constructor [`lib/ingestion/errors.ts`]
- [x] [Review][Patch] UUID version nibble set to `0x50` (v5, SHA-1) but implementation uses SHA-256 — corrected to `0x80` (v8, RFC 9562) [`lib/ingestion/deterministic-id.ts`]
- [x] [Review][Patch] Jira `uniqueKey` includes `JSON.stringify(snapshot)` — removed snapshot from uniqueKey; now uses `issueKey|webhookEvent|timestamp.toISOString()` only [`lib/ingestion/jira/normalize.ts`]
- [x] [Review][Patch] `Number.parseInt` too lenient for Slack timestamp — replaced with `Number()` + `/^\d+$/` regex guard [`lib/ingestion/slack/verify.ts`]
- [x] [Review][Patch] DLQ `repo.append` failure inside catch blocks is unhandled — wrapped DLQ appends in try/catch with `console.error`; original DLQ response still returned [`lib/ingestion/pipeline.ts`]
- [x] [Review][Patch] `verifySlackRequest` has zero test coverage — added `tests/ingestion/slack.verify.unit.test.ts` with 7 cases: valid HMAC, tampered HMAC, null signature, null timestamp, replay, non-numeric timestamp, wrong secret [`tests/ingestion/slack.verify.unit.test.ts`]
- [x] [Review][Patch] Unit tests superficial — expanded Slack tests (anchor-absent, empty thread_ts, missing fields, non-numeric ts, determinism); expanded Jira tests (fallback timestamp, negative timestamp, null/array assignee, missing issue/key/fields) [`tests/ingestion/`]
- [x] [Review][Patch] Empty request body DLQ'd with wrong error code — empty body now routes directly to `ingestSlackInvalidJson`/`ingestJiraInvalidJson` before JSON.parse [`lib/ingestion/pipeline.ts`]
- [x] [Review][Patch] `event.thread_ts = ""` (empty string) causes broken `threadId` — added `&& event.thread_ts.length > 0` guard; falls back to `ts` [`lib/ingestion/slack/normalize.ts`]
- [x] [Review][Patch] Negative finite `root.timestamp` accepted as valid Jira event timestamp — added `&& root.timestamp > 0` guard; falls back to `issue.updated` [`lib/ingestion/jira/normalize.ts`]
- [x] [Review][Patch] `req.text()` unhandled rejection in both route handlers — wrapped in try/catch returning `{ error: 'body_read_error', status: 400 }` [`app/api/ingest/slack/route.ts`, `app/api/ingest/jira/route.ts`]
- [x] [Review][Patch] `fields.assignee` as array silently becomes `undefined` — array branch now explicitly sets `assignee = null` [`lib/ingestion/jira/normalize.ts`]
- [x] [Review][Patch] Integration tests can `TRUNCATE TABLE event_log` against any database — added `beforeAll` guard asserting `DATABASE_URL_TEST` is set [`tests/ingestion/pipeline.integration.test.ts`]
- [x] [Review][Patch] `eslint` script missing path argument — changed to `"next lint"` [`package.json`]
- [x] [Review][Patch] `forceExit: true` conceals connection leak — removed; `afterAll` in integration test calls `prisma.$disconnect()` for proper cleanup [`jest.config.cjs`]
- [x] [Review][Defer] Raw `rawEvent` / `rawIssue` stored verbatim in every normal event — no size cap (4 KB snippet guard exists only for DLQ rows); rich Slack block kit or many Jira custom fields will cause row bloat over time — deferred, pre-existing design decision
- [x] [Review][Defer] `ingestSlackInvalidJson` and `ingestJiraInvalidJson` are exact duplicates — differ only by vendor string; should be unified as `ingestInvalidJson(vendor, rawBody)` — deferred, pre-existing
- [x] [Review][Defer] `--runInBand` applied globally, serializing unit tests alongside integration tests — no `test:unit` script for fast-only runs — deferred, pre-existing

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-11 | dev-story (Composer) | Slack/Jira ingest pipeline, API routes, DLQ via SystemGeneratedEvent, unit + integration tests |
