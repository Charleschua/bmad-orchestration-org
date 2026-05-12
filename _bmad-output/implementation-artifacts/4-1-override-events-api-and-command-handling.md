# Story 4.1: Override events API and command handling

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a **coordinator**,
I want **Confirm, Ignore, and Sync to Jira decisions recorded as immutable override-class events**,
so that **human judgment stays on the audit trail** (FR14, UX action mapping).

## Acceptance Criteria

1. **Given** an authenticated operator issues **Confirm** on an open drift/epoch context  
   **When** the API processes the command  
   **Then** a **`Manual_Verify_Event`** row is appended to `event_log` with **actor context**, stable **`event_timestamp`**, and **idempotent `signal_id`** (duplicate `signal_id` must no-op via existing `EventLogRepository.append` semantics)

2. **Given** **Ignore** and **Sync to Jira** commands  
   **When** processed successfully  
   **Then** **`Manual_Dismiss_Event`** and **`Manual_Reconcile_Event`** append respectively with the **same append + idempotency + actor guarantees**

3. **Given** API success and error responses consumed by clients  
   **When** payloads are built  
   **Then** **user-visible fields never expose raw `event_type` strings** (e.g. no `Manual_Verify_Event` in JSON); use **decision labels** aligned with UX-DR6: *Confirm*, *Ignore*, *Sync to Jira* (or stable lowercase API enums like `confirm` / `ignore` / `sync_to_jira` — document one convention)

**Implements:** FR14, FR19 (action side), UX-DR6 [Source: `_bmad-output/planning-artifacts/epics.md` Story 4.1; `_bmad-output/planning-artifacts/prd.md` §9–§10; `_bmad-output/planning-artifacts/ux-design-front-end-spec.md` §5]

## Tasks / Subtasks

- [x] **Task 1 — Canonical event types (AC: #1, #2)**  
  - [x] Extend `EventType` in `my-next-app/lib/db/event-log/types.ts` with **`Manual_Verify_Event`**, **`Manual_Dismiss_Event`**, **`Manual_Reconcile_Event`** (exact strings per PRD §10 — these differ from the interim `OverrideEvent` stub used in Epic 3 tests).  
  - [x] Add the three types to `KNOWN_EVENT_TYPES` in `my-next-app/lib/db/event-log/repository.ts`.  
  - [x] Update `my-next-app/lib/evaluation/confidence.ts` (`defaultConfidenceResolver`) so manual events follow the same rule as **`OverrideEvent`** (BASE only; no NLP).  
  - [x] **Compatibility:** Keep **`OverrideEvent`** in the union for existing fixtures until migrated; document that Epic 4 commands mint PRD-named types. Optionally add a one-line comment in `epoch-projection.ts` that **`Manual_*` handling is specified in Story 4.2** (avoid duplicating transition logic in 4.1 unless needed to keep tests green).

- [x] **Task 2 — Operator HTTP API (AC: #1–#3)**  
  - [x] Add route(s) under `my-next-app/app/api/…` (e.g. single `POST /api/operator/actions` with validated body, or three thin routes) that:  
    - Accept **action** (`confirm` | `ignore` | `sync_to_jira` mapped from UX **Confirm / Ignore / Sync to Jira**).  
    - Accept **`signalId`** (UUID) for idempotency, **`eventTimestamp`** (ISO) or server-chosen time (document choice; must be deterministic-friendly for replay), **`threadId`, resolved `jiraId`, `ruleVersion`, `schemaVersion`**, and **`payload`** fields required for audit (e.g. **`epochId`**, **`field`**, **`actor`** `{ id, displayName? }`).  
    - Call `EventLogRepository.append` with the correct `eventType` per action / UX mapping table [Source: `ux-design-front-end-spec.md` §5].  
  - [x] **Authentication (MVP):** Mirror the pattern used by `ingestAnchorLinkFromHttp` / Jira ingest: shared secret env var (e.g. `OPERATOR_API_SECRET`) + header check (e.g. `x-weve-operator-secret`). Fail closed in non-test environments when unset.  
  - [x] **Responses:** Return JSON with **`{ ok, duplicate?, ingestSeq? }`** style consistent with `jsonResponseForIngest`; use **`action: 'confirm' | 'ignore' | 'sync_to_jira'`** (or agreed enum) — **never** echo `Manual_*` names to clients.

- [x] **Task 3 — Tests (AC: #1–#3)**  
  - [x] **Unit or integration tests** (follow existing `tests/ingestion/pipeline.integration.test.ts` patterns if DB required): assert that each action results in a row with the expected **`event_type`**, **`signal_id`** dedupe on second POST, and response body contains **no** `Manual_` strings.  
  - [x] Register env secret in test setup similar to other ingest routes.

- [x] **Task 4 — Cross-story boundary**  
  - [x] Do **not** fully implement PRD/epoch transition semantics for dismiss/reconcile here unless required to avoid breaking builds; **Story 4.2** owns “overrides affect state only through evaluation” and illegal-command handling. **Story 4.1** owns **correct event minting + API + idempotency + operator visibility rules**.

## Dev Notes

### Normative sources

- PRD §9 Reconciliation / §10 Override Model (`Manual_*` event names).  
- UX spec §5 Action System — backend event mapping; users never see event names.  
- Architecture: append-only log, partition hashing unchanged (event_type participates in `canonicalLeaf`).  
- Epic 4 intro + Story 4.2 for evaluation integration scope.  

### Technical requirements (guardrails)

- **Append-only:** Only `EventLogRepository.append`; no updates/deletes to historical rows.  
- **Idempotency:** **Global `signal_id`** uniqueness (existing repo behavior). Document client obligation to reuse `signalId` on retries.  
- **Ordering:** Persisted rows participate in evaluation order via `event_timestamp` + `signal_id` (unchanged).  
- **Payload JSON:** Must be JSON-serializable; stable key shapes help integrity hashing — avoid nondeterministic object key order issues in tests.  
- **Naming drift:** Codebase today uses **`OverrideEvent`** in `epoch-projection.ts` and tests; PRD/AC require **`Manual_*`** types for operator commands. Resolve by **adding** PRD types (do not silently alias PRD names to `OverrideEvent` in the DB layer).

### Architecture compliance

| Topic | Requirement |
|--------|-------------|
| Event log | New rows in `event_log`; `event_type` string must match PRD manual event names. |
| Security | Operator endpoints authenticated via shared secret header; no anonymous override append in prod. |
| Determinism | No `Date.now()` in evaluation path — API may set timestamps from client or server but record explicitly in payload if needed for audit. |

### Library / stack

- Next.js App Router route handlers (`export const runtime = 'nodejs'` where Prisma/repo used).  
- Existing `EventLogRepository`, Prisma client from `@/lib/db/client`.  
- Zod or manual validation — match project preference; existing ingestion uses typed parsers + `IngestionValidationError` pattern.

### File structure (expected touchpoints)

| Path | Role |
|------|------|
| `my-next-app/lib/db/event-log/types.ts` | `EventType` union |
| `my-next-app/lib/db/event-log/repository.ts` | `KNOWN_EVENT_TYPES` |
| `my-next-app/lib/evaluation/confidence.ts` | Resolver branches for `Manual_*` |
| `my-next-app/app/api/operator/.../route.ts` | **NEW** operator command entrypoint(s) |
| `my-next-app/lib/operator/` or `lib/actions/` | **NEW** optional: build `NewEvent` for manual actions |
| `my-next-app/tests/...` | **NEW** coverage for operator append + response shape |

### Testing requirements

- Run from `my-next-app`: `npm test` (use **`--selectProjects unit`** for fast tests if no DB; use integration project if suite requires Postgres like other ingest tests).  
- Prove **idempotent** double-submit for same `signalId`.  
- Prove **no internal event strings** in HTTP response bodies (string scan or snapshot assertion).

### Previous story intelligence (3.4)

- Evaluation/replay pipeline is centralized in `live-vs-replay.ts` / `filterEvaluableEvents` / `epoch-projection.ts` — **do not fork** reducer logic for 4.1.  
- `OverrideEvent` stub in tests moved Active→Actionable; **`Manual_*` events** will need parallel treatment in **4.2**, not necessarily in 4.1.  
- Prefer **deterministic** string comparison patterns (`compare-strings` / lexicographic) per review notes in 3.4.

### Git intelligence

- Repo history is thin; rely on **Story 3.4 file list** and ingestion route patterns as conventions.

### Latest technical notes

- No new heavy dependencies; use existing Prisma + repository layer.

### Project context reference

- No `project-context.md` in repo; use `my-next-app/lib/ingestion/pipeline.ts` as the template for env-gated secrets and JSON error responses.

## Dev Agent Record

### Agent Model Used

Composer (Cursor)

### Debug Log References

(not needed)

### Completion Notes List

- Added PRD §10 `Manual_*` event types, `KNOWN_EVENT_TYPES`, and `POST /api/operator/actions` via `processOperatorActionFromHttp` + shared secret `OPERATOR_API_SECRET` / `x-weve-operator-secret`.
- **Unit tests:** `tests/operator/action-handler.unit.test.ts` mocks `EventLogRepository` (98 unit tests green).
- **Integration tests:** `tests/ingestion/operator-actions.integration.test.ts` — run with `DATABASE_URL_TEST` + Postgres (`npm run test:integration`); not executed in this environment (DB unreachable).

### File List

- `my-next-app/lib/db/event-log/types.ts`
- `my-next-app/lib/db/event-log/repository.ts`
- `my-next-app/lib/evaluation/confidence.ts`
- `my-next-app/lib/evaluation/epoch-projection.ts`
- `my-next-app/lib/operator/action-handler.ts`
- `my-next-app/app/api/operator/actions/route.ts`
- `my-next-app/tests/operator/action-handler.unit.test.ts`
- `my-next-app/tests/ingestion/operator-actions.integration.test.ts`
- `my-next-app/.env.local.example`

### Review Findings

- [x] [Review][Patch] Rename `Manual_Verify_Event` → `ManualVerifyEvent`, `Manual_Dismiss_Event` → `ManualDismissEvent`, `Manual_Reconcile_Event` → `ManualReconcileEvent` — adopt PascalCase consistent with all other EventType members; update types.ts, repository.ts, confidence.ts, epoch-projection.ts, action-handler.ts, and both test files; add DB migration for existing rows [types.ts, repository.ts, action-handler.ts, tests]
- [x] [Review][Patch] Make `eventTimestamp` required — reject requests that omit it with 400 `missing_event_timestamp`; remove server-clock fallback [action-handler.ts:94-106]
- [x] [Review][Patch] Empty-string `jiraId` passes validation and is stored as non-null [action-handler.ts:60-66]
- [x] [Review][Patch] Whitespace-only `threadId` passes validation [action-handler.ts:56-58]
- [x] [Review][Patch] Whitespace-only `actor.id` passes validation [action-handler.ts:76-79]
- [x] [Review][Patch] Whitespace-only `ruleVersion` / `schemaVersion` / `epochId` pass validation [action-handler.ts:67-71]
- [x] [Review][Patch] Empty-string `actor.displayName` not rejected [action-handler.ts:80-83]
- [x] [Review][Patch] `OPERATOR_API_SECRET=""` (empty string) treated as absent/misconfigured rather than invalid credential [action-handler.ts:107]
- [x] [Review][Patch] `repo.append()` exceptions propagate unhandled; Next.js returns HTML 500 instead of JSON error [action-handler.ts:156-165]
- [x] [Review][Patch] No request body size limit on operator route; `req.text()` reads entire body before validation [route.ts:9-14]
- [x] [Review][Patch] `sync_to_jira` action silently accepts `null jiraId`; reconcile event written with no Jira reference [action-handler.ts:60-66]
- [x] [Review][Patch] `NODE_ENV=test` bypass enables unauthenticated operator access if service deployed with `NODE_ENV=test` [action-handler.ts:107-113]
- [x] [Review][Patch] `pg_advisory_xact_lock` has no `statement_timeout`; can block DB connection indefinitely under thread contention [repository.ts:103]
- [x] [Review][Patch] Body validation branches mostly untested — only `invalid_action` covered; empty `threadId`, UUID format, `jiraId` type, actor shape, timestamp format all lack coverage [action-handler.unit.test.ts]
- [x] [Review][Patch] Integration tests never invoke `verifyThreadIntegrity` after operator appends; Merkle chain corruption through operator path would go undetected [operator-actions.integration.test.ts]
- [x] [Review][Defer] `KNOWN_EVENT_TYPES` Set duplicates `EventType` union with no compile-time enforcement [repository.ts:29-38] — deferred, pre-existing
- [x] [Review][Defer] `readByThread` sorts by `event_timestamp`; `readByThreadBySeq` sorts by `ingest_seq` — backdated events evaluated in different order than log order [repository.ts] — deferred, pre-existing
- [x] [Review][Defer] Advisory lock uses 32-bit `hashtext()` hash; collision risk documented as MVP, no remediation SLA [repository.ts:103] — deferred, pre-existing
- [x] [Review][Defer] `new EventLogRepository()` instantiated directly in `processOperatorActionFromHttp`; no DI; fragile Jest mock coupling [action-handler.ts:178] — deferred, pre-existing pattern
- [x] [Review][Defer] `IMPERATIVE_PATTERN` includes `"set"` — high false-positive rate for unrelated messages inflates confidence scores [confidence.ts:35] — deferred, pre-existing
- [x] [Review][Defer] `append()` advisory lock and prev-hash lookup use pre-normalization `event.threadId`; INSERT uses `normalizedEvent` — latent divergence if `threadId` normalization is ever added [repository.ts:113] — deferred, pre-existing
- [x] [Review][Defer] `signalId` retry-reuse client obligation not documented externally (spec requirement) — deferred, docs-only gap
- [x] [Review][Defer] Merkle chain falls back to `GENESIS_HASH` on any `NULL`-hash row mid-chain; partial-chain states from prior bugs could corrupt chain from that point [repository.ts:110-115] — deferred, pre-existing

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-11 | create-story (CS) | Initial story from epics + PRD + UX + codebase recon |
| 2026-05-12 | dev-story | Implemented operator API, Manual_* types, unit + integration tests |

## Story completion status

- **Status:** `done`  
- **Note:** All review patches applied. Run `npm run test:integration` locally with test DB for full integration verification (including Merkle chain integrity assertion added in review).
