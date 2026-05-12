# Story 3.3: Drift epoch lifecycle and state projection

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As an operator-facing service,
I want epochs created and transitioned only via evaluation rules,
so that UI can query materialized drift state safely.

## Acceptance Criteria

1. **Given** intent vs Jira snapshot mismatch with confidence ≥ thresholds and no conflicting open epoch  
   **When** evaluation runs  
   **Then** an epoch is opened with deterministic identifiers derived from architecture keys

2. **Given** reconciliation conditions met  
   **When** evaluation runs  
   **Then** epochs transition to Reconciled without rewriting historical epoch records (append deltas only)

3. **Given** archiving rules fire  
   **When** evaluation processes inactivity/disposal events  
   **Then** epochs move to Archived/Closed equivalents in projection with timestamps driven by configured policy

## Tasks / Subtasks

- [x] Task 1 — Epoch identity + projection types (AC: #1)  
  - [x] Add `my-next-app/lib/evaluation/epoch-types.ts` (or under `epoch/`): reuse {@link FieldKey} from `field-key.ts`; define **epoch status** aligned with PRD §13 (`Active` opening an epoch — map “no prior open epoch” to initial status per PRD; `Actionable`, `Reconciled`, `Archived`).  
  - [x] Encode **deterministic epoch key**: logical identity = `(threadId, field, epochIndex)` with `epochIndex` a non-negative integer **monotonic per (threadId, field)** derived only from evaluation (count of *closed* prior epochs + 1 for open, or explicit counter from folded history — document chosen rule in Dev Notes).  
  - [x] Export serializable **projection row** shape for UI/query: e.g. `epochId`, `threadId`, `field`, `epochIndex`, `status`, `openedAt` (from triggering event), `lastTransitionAt`, `epochConfidence`, `intentValue`, `jiraValue` (string snapshots at last eval). No DB required in 3.3 unless story extends to Prisma — **pure in-memory projection from evaluable stream** is acceptable if tests prove determinism.

- [x] Task 2 — Jira snapshot + intent inputs per eval tick (AC: #1–#3)  
  - [x] Define **`latestJiraFieldSnapshot(threadEvents: CanonicalEvent[]): Partial<Record<FieldKey, string>>`** (or per-field helper): walk **evaluation-ordered** stream (`sortEventsForEvaluation` / same order as reducer); for each `JiraEvent`, merge `extractJiraFieldContributions` so **latest Jira row wins** per field (timestamp + signal_id tie-break consistent with reducer semantics where applicable).  
  - [x] Reuse `reduceFieldIntentVector({ events, ruleVersion, confidence })` with **`defaultConfidenceResolver`** and same `ruleVersion` filter contract as 3.1.  
  - [x] **Epoch frontier** (PRD §4): open new epoch for field `f` iff: `jiraId` resolved on thread (non-null on evaluable context — document: use latest known `jiraId` from stream, e.g. last non-null row in thread); `vectors[f]` exists; `vectors[f].confidence >= 0.5`; `vectors[f].value !== jiraSnapshot[f]` (normalized string compare); **no** existing open epoch for `(threadId, f)` in folded state.

- [x] Task 3 — State machine + append-only transition log (AC: #2, #3)  
  - [x] Implement fold: `projectDriftEpochs(args: { events: CanonicalEvent[]; ruleVersion: string }): EpochProjectionResult` returning **ordered transition list** (append-only) + **final epoch rows** per open/closed epoch.  
  - [x] **Epoch_Confidence** (PRD §6): `max` of winning signal confidence for that field **while epoch open** (update on each eval tick when intent vector for `f` changes).  
  - [x] **Active → Actionable**: when `epochConfidence >= 0.8` **OR** `OverrideEvent` appears in stream (minimal: if `eventType === 'OverrideEvent'`, treat as shortcut to Actionable for targeted epoch if payload encodes field/thread — if payload not yet stable, document stub + TODO for Story 4.2).  
  - [x] **Actionable → Reconciled**: when `jiraSnapshot[f] === vectors[f].value` (both defined, strict equality after trim).  
  - [x] **Any → Archived**: configurable `inactivityMs` default **14 days** (PRD §13 / architecture §13); archive when `nowRef - lastRelevantEventTimestamp >= inactivityMs` where `nowRef` is **`max(event_timestamp)` across evaluable stream** (deterministic “evaluation clock”, not `Date.now()`). **Jira deletion**: if ingest exposes deletion in `JiraEvent` payload in this codebase, hook it; else document **defer** with follow-up story reference.

- [x] Task 4 — Unit tests + golden fixtures (AC: #1–#3)  
  - [x] `my-next-app/tests/evaluation/epoch-projection.unit.test.ts`: synthetic **CanonicalEvent[]** arrays — open epoch on mismatch; no double-open; reconcile closes **without mutating prior transition entries** (append new `Reconciled` transition); epoch confidence monotonic max; inactivity archive uses `nowRef` from last event.  
  - [x] At least one test: **same stream, two runs** → byte-identical projection (`JSON.stringify` stable ordering).  
  - [x] **Optional** JSON fixture under `tests/evaluation/fixtures/epoch/` if it keeps tests clearer.

## Dev Notes

### Normative sources

- PRD §3 Drift Thread & Epoch; §4 Epoch Frontier; §6 Epoch_Confidence; §9 Reconciliation; §13 State Machine.  
- Architecture §4 Drift Model; §11 State Store (projection derived only); §13 Field-level state machine.

### Alignment details

- **Architecture epoch key** (§4): `(thread_id + epoch_index + field)` — keep field as `FieldKey`; `epochIndex` must be derivable deterministically from event history.  
- **Jira anchor resolved** (PRD §4): tie to `jiraId !== null` on relevant Slack rows or presence of anchor — mirror how 3.1/2.x treat thread; if ambiguous, use **last non-null `jiraId`** on any event in thread ordered by evaluation order.  
- **No hidden state**: projection function must be pure in `events + ruleVersion + policy constants` (plus explicit `inactivityMs` param for tests).

### Prior story intelligence

- `filterEvaluableEvents`, `sortEventsForEvaluation`, `reduceFieldIntentVector`, `extractJiraFieldContributions`, `defaultConfidenceResolver` — all live under `my-next-app/lib/evaluation/`.  
- Story 4.x will deepen `OverrideEvent` payload contracts — keep extension points typed, not ad-hoc strings.

### Project structure

- New logic under `my-next-app/lib/evaluation/` (`epoch-*.ts` or `epoch/`).  
- Tests: `my-next-app/tests/evaluation/`.  
- Run `npm test -- --selectProjects unit` from `my-next-app/`.

### References

- [Source: `_bmad-output/planning-artifacts/epics.md` — Epic 3, Story 3.3, FR9/FR10/FR11/FR15/FR16]  
- [Source: `_bmad-output/planning-artifacts/prd.md` — §3–§4, §6, §9, §13]  
- [Source: `_bmad-output/planning-artifacts/architecture.md` — §4, §11, §13]  
- [Source: `my-next-app/lib/evaluation/intent-reducer.ts`]  
- [Source: `my-next-app/lib/evaluation/jira-field-extract.ts`]  
- [Source: `my-next-app/lib/evaluation/quarantine-eligibility.ts` — evaluation sort]

## Dev Agent Record

### Agent Model Used

Composer (Cursor)

### Debug Log References

(none)

### Completion Notes List

- Implemented pure `projectDriftEpochs` fold with `epoch-types`, `latestJiraFieldSnapshot` / `latestResolvedJiraId`, and append-only transitions; optional `inactivityMs` (default 14d) for tests and policy.
- **Epoch_Confidence** while **Active**/**Actionable**: running max of winning-field confidence; projection rows now `patchRow` when confidence or intent value changes so open epochs expose up-to-date `epochConfidence` (not only at `Opened`).
- Unit tests use Jira payloads **without** `status` when Slack must own status intent (Jira tier outranks Slack in the reducer). `npm test -- --selectProjects unit`: 88 passed. Integration suites require `DATABASE_URL_TEST` or `DATABASE_URL` (not run in this environment).
- Jira issue **delete** semantics: deferred (not represented on `JiraEvent` in this codebase); follow Epic 2/ingest stories if deletion payloads appear later.

### File List

- `my-next-app/lib/evaluation/epoch-types.ts`
- `my-next-app/lib/evaluation/jira-field-snapshot.ts`
- `my-next-app/lib/evaluation/epoch-projection.ts`
- `my-next-app/tests/evaluation/epoch-projection.unit.test.ts`

### Review Findings

**[Review][Patch] P1 — Active→Reconciled state machine bypass** `[x]`  
Added `st.status === 'Actionable'` guard to reconciliation check in `epoch-projection.ts`. Epoch must pass through `BecameActionable` before it can reconcile. Updated `reconciles append-only` test to inject an `OverrideEvent` prior to the reconciling Jira row.

**[Review][Patch] P2 — Inner-loop inactivity used `t` (mid-stream) not `nowRef`** `[x]`  
`tryInactivity` now uses `nowRef` as the archive timestamp (consistent with post-loop and spec AC3).

**[Review][Patch] P3 — `localeCompare` without locale in `jira-field-snapshot.ts`** `[x]`  
Replaced `e.signalId.localeCompare(prev.signalId) > 0` with `e.signalId > prev.signalId` for deterministic lexicographic byte comparison.

**[Review][Patch] P4 — Empty-string spurious reconciliation** `[x]`  
Added `intentNorm.length > 0 && jiraNorm.length > 0` guards to reconciliation check (combined with P1 fix).

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-11 | create-story | Initial story from epics + PRD §3–§13 + architecture drift/projection sections |
| 2026-05-11 | dev-agent | Story 3.3: drift epoch projection, Jira snapshot helpers, unit tests, sprint → review |
