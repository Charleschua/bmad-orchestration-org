# Story 3.1: Deterministic field-level intent reducer

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a reconciliation engineer,
I want intent vectors derived purely from ordered evaluable events for each thread and rule version,
so that each field’s truth is explainable, stable, and replay-identical.

## Acceptance Criteria

1. **Given** the ordered evaluable event stream for a `thread_id` (same order as `EventLogRepository.readByThread`: `event_timestamp` ASC, `signal_id` ASC, after `filterEvaluableEvents`) and a target `rule_version`  
   **When** field-level reduction runs  
   **Then** each entry in `Field_Intent_Vector` follows strict precedence: explicit Jira snapshot overrides implicit Slack-derived context; then higher **signal confidence**; then later `event_timestamp`; then lexicographic `signal_id` tie-break — **and signals below 0.5 confidence are excluded from contributing** (per architecture §5–§6).

2. **Given** two or more conflicting candidate contributions for the same field (`status` | `assignee` | `due_date`)  
   **When** reduction runs  
   **Then** the winning value and provenance (`signalId`, source event type, rule_version) match **golden vector fixtures** exactly — **without** using `ingest_seq` or ingestion wall-clock ordering (evaluation order is `event_timestamp` + `signal_id` only).

3. **Given** signals that touch different fields  
   **When** reduction runs  
   **Then** each field is computed **independently** — no shared mutable state across fields; no cross-field coupling in code paths.

## Tasks / Subtasks

- [x] Task 1 — Epic 2 retrofit: single quarantine eligibility source + sort helper (AC: #1–#3)
  - [x] Refactor `my-next-app/lib/evaluation/quarantine-eligibility.ts` so **one** function (e.g. `isSlackQuarantinedPendingLink(e: CanonicalEvent)`) encodes “Slack row needs anchor link before it counts as evaluable”; `filterEvaluableEvents` must call that helper only — **remove duplicated condition logic** between `filterEvaluableEvents` and `slackNeedsQuarantineRelease` (Epic 2 retro **T1**).
  - [x] Export a single **evaluable-stream sort** used anywhere in-memory sorting is needed: either delegate to `compareEventsForEvaluationOrder` or replace it with a thin wrapper `sortEventsForEvaluation(events: CanonicalEvent[]): CanonicalEvent[]` that sorts with that comparator — and **call it** from the intent reducer if it ever receives unsorted input (Epic 2 retro **T2** — no unused exported sort).
  - [x] Optionally extract **shared `UUID_RE`** to `my-next-app/lib/utils/uuid.ts` and import from `repository.ts` / `anchor-link.ts` (Epic 2 retro **T3**); if skipped, document why in Completion Notes.

- [x] Task 2 — Field model + confidence interface (AC: #1)
  - [x] Add `my-next-app/lib/evaluation/field-key.ts` (or types under `intent/`) — union `FieldKey = 'status' | 'assignee' | 'due_date'` aligned with PRD/examples.
  - [x] Add `ConfidenceResolver` type: `(event: CanonicalEvent) => number` in `my-next-app/lib/evaluation/confidence.ts`. Ship **`defaultConfidenceResolver`** returning **0.5** for all events (BASE only) so Story 3.1 ships without Story 3.2 feature engine; document that 3.2 will replace the body of this module **without** changing reducer signatures.
  - [x] Golden / unit tests may pass a **custom resolver** to simulate `< 0.5` speculative exclusion and `> 0.5` precedence without implementing full regex features early.

- [x] Task 3 — Signal → field contributions (AC: #1–#3)
  - [x] **JiraEvent:** read field snapshots from `payload.fields` (see `my-next-app/lib/ingestion/jira/normalize.ts` — shape: `status?.name` / `status?.id`, `assignee`, `duedate`). Map to normalized `FieldKey` values (document serialization in Dev Notes e.g. status as string name, assignee as `accountId` or agreed canonical string).
  - [x] **SlackSignalEvent:** add minimal `extractSlackFieldCandidates(text: string): Partial<Record<FieldKey, string>>` (or per-field optional) using **small, documented regex/table** in `my-next-app/lib/evaluation/slack-field-extract.ts` — enough for golden fixtures; no NLP. If no candidate for a field, that signal does not contribute to that field.
  - [x] **Other event types** in evaluable stream (`SignalAnchorLinkEvent`, etc.): must not break reducer — typically no field contributions unless explicitly documented; default **ignore** for intent extraction.

- [x] Task 4 — Reducer core (AC: #1–#3)
  - [x] Implement `reduceFieldIntentVector(args: { events: CanonicalEvent[]; ruleVersion: string; confidence: ConfidenceResolver }): FieldIntentVectorResult` in `my-next-app/lib/evaluation/intent-reducer.ts` (exact name flexible).
  - [x] Input `events` must be **pre-filtered evaluable** stream; reducer **must** sort with `sortEventsForEvaluation` (or equivalent) before scanning if the caller passes unsorted data.
  - [x] For each `FieldKey`, scan sorted stream; collect **candidates** that propose a value for that field; drop candidates where `confidence(event) < 0.5`; choose winner by precedence (**JiraEvent beats SlackSignalEvent** for that field’s candidate; then confidence; then `eventTimestamp`; then `signalId` lexicographic). Document this merge rule in a single `compareCandidatePrecedence(a, b)` with unit tests.
  - [x] Output shape: map `FieldKey` → `{ value: string; winningSignalId: string; sourceEventType: EventType; confidence: number }` or equivalent **serializable** structure suitable for golden JSON (includes `ruleVersion` on winners for replay fixtures).

- [x] Task 5 — Golden fixtures + tests (AC: #2, #3)
  - [x] Add `my-next-app/tests/evaluation/fixtures/intent/` JSON files: each lists ordered fixture events (minimal CanonicalEvent-like objects **or** builders from factories) + expected vector per field.
  - [x] `my-next-app/tests/evaluation/intent-reducer.unit.test.ts` — load fixtures; run reducer; `expect` deep equality on full result.
  - [x] Explicit tests: **cross-field independence** (field A change must not alter field B’s winner); **ingest_seq ignored** (construct two events with inverted ingest_seq but ordered timestamps/signal_ids — result follows evaluation order only).
  - [x] Optional: one integration test with `DATABASE_URL_TEST` appending real rows then `readEvaluableForThread` → reducer — only if cheap; unit-first is acceptable for 3.1.

## Dev Notes

### Normative precedence (merge architecture.md §5 and prd.md §5)

Apply **in order** when picking the winning candidate among remaining signals (after excluding `confidence < 0.5`):

1. **Source class:** `JiraEvent` **strictly outranks** `SlackSignalEvent` for the same field (explicit Jira anchor / snapshot vs implicit Slack text).
2. **Confidence:** higher `ConfidenceResolver(event)` wins.
3. **Time:** later `eventTimestamp` wins.
4. **Tie-break:** lexicographic compare on `signalId` (UUID string).

Architecture [Source: `_bmad-output/planning-artifacts/architecture.md` §5–§6]: field independence; speculative `< 0.5` excluded from computation; conflict rules 1–3 on timestamp and signal_id — extended here with PRD confidence ordering and Jira-vs-Slack source rule.

PRD [Source: `_bmad-output/planning-artifacts/prd.md` §5]: same field set (`status`, `assignee`, `due_date`); resolution rules list anchor, confidence, timestamp, signal_id.

### Evaluation order vs hash chain

- **Evaluation / replay ordering** uses `event_timestamp` ASC, `signal_id` ASC — matches `readByThread` and `compareEventsForEvaluationOrder`. [Source: `my-next-app/lib/db/event-log/repository.ts` — `readByThread` orderBy; `my-next-app/lib/evaluation/quarantine-eligibility.ts`]
- **Never** use `ingest_seq` for intent ordering (architecture: evaluation-based ordering, not ingestion-based).

### Inputs to reducer

- Always start from **evaluable** events: `EventLogRepository.readEvaluableForThread(threadId)` **or** `filterEvaluableEvents(await readByThread(...))` — quarantined unanchored Slack must not appear. [Source: Epic 2 Story 2-3]

### Type registry cleanup

- If `QuarantineEvent` still appears in any stale type union or docs, remove (Epic 2 retro **T4**). Current `EventType` in `types.ts` should list only real discriminators.

### Project structure

All implementation under `my-next-app/lib/evaluation/` unless a shared util is justified. Tests under `my-next-app/tests/evaluation/`. Follow existing Jest layout (`jest.config.cjs`, `ts-jest`, `DATABASE_URL_TEST` only when integration tests run).

### Testing standards

- Unit tests must not require Postgres unless using the optional integration test.
- Use same import alias `@/` as existing files.
- Match formatting and export style of `quarantine-eligibility.ts` and `repository.ts`.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md` — Epic 3, Story 3.1, FR6/FR7/FR10]
- [Source: `_bmad-output/planning-artifacts/architecture.md` — §5 Intent Vector Computation, §6 Confidence, §7 Quarantine]
- [Source: `_bmad-output/planning-artifacts/prd.md` — §5 Intent System]
- [Source: `_bmad-output/implementation-artifacts/epic-2-retro-2026-05-11.md` — action items T1–T4 embedded in Task 1–2 above]
- [Source: `my-next-app/lib/evaluation/quarantine-eligibility.ts` — current filter + sort comparator]
- [Source: `my-next-app/lib/db/event-log/repository.ts` — `readEvaluableForThread`, ordering]
- [Source: `my-next-app/lib/ingestion/jira/normalize.ts` — `payload.fields` snapshot shape]
- [Source: `my-next-app/lib/ingestion/slack/normalize.ts` — Slack payload shape for text extraction]

### Jira / Slack serialization (Story 3.1)

- **Jira** intent values: `status` from snapshot `fields.status.name`, else `fields.status.id`; `assignee` from `fields.assignee.accountId`, else `displayName`; `due_date` from `duedate` (ISO date substring when longer than 10 chars).
- **Slack** heuristic parse in `slack-field-extract.ts`: `status:`, `assignee:`, `due:` / `due date:` documented inline — fixture-driven only.

## Dev Agent Record

### Agent Model Used

composer (Cursor agent implementing dev-story workflow)

### Debug Log References

_None._

### Completion Notes List

- Epic 2 retro **T1–T3** delivered: canonical `isSlackQuarantinedPendingLink`; `sortEventsForEvaluation`; shared `UUID_RE`. `slackNeedsQuarantineRelease` remains as a shim delegating to the new helper for existing imports/tests.
- Reducer pipeline: **`reduceFieldIntentVector`**, **`compareCandidatePrecedence`**, **`defaultConfidenceResolver`**, Jira + Slack extractors, four golden JSON fixtures, **`intent-reducer.unit.test.ts`** (ingest-seq shuffle, `<0.5` exclusion, cross-field perturbation, benign `SignalAnchorLinkEvent`, `rule_version` filtering).
- Optional DB integration reducer path **skipped** per story allowance (unit-first); integration suites not re-run locally without `DATABASE_URL_TEST`.

### File List

- `my-next-app/lib/utils/uuid.ts`
- `my-next-app/lib/evaluation/quarantine-eligibility.ts`
- `my-next-app/lib/evaluation/field-key.ts`
- `my-next-app/lib/evaluation/confidence.ts`
- `my-next-app/lib/evaluation/jira-field-extract.ts`
- `my-next-app/lib/evaluation/slack-field-extract.ts`
- `my-next-app/lib/evaluation/intent-reducer.ts`
- `my-next-app/lib/db/event-log/repository.ts`
- `my-next-app/lib/ingestion/anchor-link.ts`
- `my-next-app/tests/evaluation/quarantine-eligibility.unit.test.ts`
- `my-next-app/tests/evaluation/intent-reducer.unit.test.ts`
- `my-next-app/tests/evaluation/fixtures/intent/jira-overrides-earlier-slack.json`
- `my-next-app/tests/evaluation/fixtures/intent/slack-vs-slack-confidence.json`
- `my-next-app/tests/evaluation/fixtures/intent/tie-break-signal-id.json`
- `my-next-app/tests/evaluation/fixtures/intent/cross-field-independence.json`
- `_bmad-output/implementation-artifacts/3-1-deterministic-field-level-intent-reducer.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml`

### Review Findings

- [x] [Review][Patch] Double confidence call + misaligned gate — `candidatesFromEvent(event, args.confidence)` calls `confidence(event)` internally and stores the result in each `IntentCandidate.confidence`; the very next line calls `args.confidence(event)` again for the `< 0.5` guard. For non-pure resolvers the stored confidence and the gate value can diverge. Fix: capture `const confVal = args.confidence(event)` once before `candidatesFromEvent` and thread it through. [`my-next-app/lib/evaluation/intent-reducer.ts`]
- [x] [Review][Patch] No documented pre-filter contract on `reduceFieldIntentVector` — unfiltered callers can pass quarantined `SlackSignalEvent` rows which produce intent candidates. Spec requires pre-filtered evaluable input. Fix: add a JSDoc `@param events - must be the output of filterEvaluableEvents` contract. [`my-next-app/lib/evaluation/intent-reducer.ts`]
- [x] [Review][Patch] `buildAnchorLinkEvent` allows re-anchoring an already-linked Slack event — no guard for `target.jiraId !== null`. Produces two conflicting `SignalAnchorLinkEvent` rows for the same target with different `jiraId` values, both persisted permanently. Fix: `if (target.jiraId !== null) throw new IngestionValidationError('ANCHOR_ALREADY_LINKED', ...)`. [`my-next-app/lib/ingestion/anchor-link.ts`]
- [x] [Review][Patch] NaN confidence corrupts `Array.sort` in `compareCandidatePrecedence` — `c = a.confidence - b.confidence` returns `NaN` when a custom resolver returns `NaN`; engine-dependent sort order results. Fix: guard `if (isNaN(a.confidence) || isNaN(b.confidence)) return 0;` before the subtraction. [`my-next-app/lib/evaluation/intent-reducer.ts`]
- [x] [Review][Patch] Malformed `payload.targetSignalId` silently voids quarantine release — if `targetSignalId` is null, a number, or missing, the `typeof tid === 'string'` guard silently skips `released.add(tid)`, leaving the targeted Slack signal quarantined forever with no warning. Fix: add a `console.warn` when the field is present but not a string. [`my-next-app/lib/evaluation/quarantine-eligibility.ts`]
- [x] [Review][Patch] Uppercase UUID breaks Merkle chain verification — `UUID_RE` accepts mixed-case UUIDs (`/i` flag); Postgres normalises to lowercase via `::uuid`. `canonicalLeaf` hashes the pre-normalised value; `verifyThreadIntegrity` sees the stored lowercase value → hash mismatch on any caller supplying an uppercase UUID. Fix: normalise `event.signalId` to lowercase before hashing in `canonicalLeaf` or before `append`. [`my-next-app/lib/utils/uuid.ts`, `my-next-app/lib/db/event-log/repository.ts`]
- [x] [Review][Patch] `readByThread` DB sort (`signal_id ASC`) may diverge from `localeCompare` for non-ASCII signal IDs — DB collation and JS `localeCompare` can differ; `filterEvaluableEvents` in memory sees a different order than intended. Fix: document that `signal_id` must be pure ASCII UUID; or enforce `localeCompare('en', {sensitivity:'base'})` in the comparator. [`my-next-app/lib/db/event-log/repository.ts`]
- [x] [Review][Patch] Plain-string `fields.status` in Jira payload silently dropped — `extractJiraFieldContributions` guards `typeof statusRaw === 'object'`, excluding payloads where status arrives as a top-level string. Produces no error and no contributor. Fix: add a `typeof statusRaw === 'string'` branch before the object guard. [`my-next-app/lib/evaluation/jira-field-extract.ts`]
- [x] [Review][Patch] Multiple `status:`/`assignee:` lines in Slack text → only first match captured — `exec` without `g` flag returns the first match; a message with two `status:` lines silently discards the last. Fix: scan for the last match (replace exec with `matchAll` + take last) or document the "first mention wins" semantics explicitly. [`my-next-app/lib/evaluation/slack-field-extract.ts`]
- [x] [Review][Patch] `compareCandidatePrecedence` missing JSDoc — Task 4 explicitly requires documenting the merge rule in this function. Fix: add a JSDoc block citing the normative precedence (source class → confidence → timestamp → signalId). [`my-next-app/lib/evaluation/intent-reducer.ts`]
- [x] [Review][Patch] `compareCandidatePrecedence` missing timestamp tie-break unit test — AC 1 requires later `eventTimestamp` to win when source class and confidence are equal; no test covers this branch. Fix: add a `it('later eventTimestamp wins when source and confidence are equal', ...)` case. [`my-next-app/tests/evaluation/intent-reducer.unit.test.ts`]
- [x] [Review][Defer] `due_date` accepts arbitrary non-date strings — `d.slice(0, 10)` is applied without ISO-8601 format validation; values like `"TBD"` or `"2024/01/01"` pass through silently. Deferred, pre-existing. [`my-next-app/lib/evaluation/jira-field-extract.ts`]
- [x] [Review][Defer] `hashtext()` 32-bit collision risk at high thread counts — `pg_advisory_xact_lock(hashtext(threadId)::bigint)` maps threads to 2³² buckets; birthday-paradox collision threshold (~65k concurrent threads) not documented. Deferred, pre-existing. [`my-next-app/lib/db/event-log/repository.ts`]

## Change Log

| Date       | Author     | Summary |
|------------|-----------|---------|
| 2026-05-11 | create-story | Initial context: epic 3.1 from epics + architecture + Epic 2 retro commitments |
| 2026-05-11 | dev-agent | Shipped deterministic field reducer, quarantine/UUID retrofit, fixtures + unit coverage |
