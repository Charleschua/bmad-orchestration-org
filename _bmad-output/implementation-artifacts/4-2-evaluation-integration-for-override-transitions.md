# Story 4.2: Evaluation integration for override transitions

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a **platform engineer**,
I want **operator manual events to change drift state only through the same deterministic evaluation fold as Slack/Jira rows**,
so that **every transition stays log-derived and auditable** (FR14–FR16, PRD §9–§10, §13).

## Acceptance Criteria

1. **Given** `ManualVerifyEvent`, `ManualDismissEvent`, and `ManualReconcileEvent` rows **interleaved** with Slack/Jira history in evaluation order  
   **When** `projectDriftEpochs` / `projectOneThread` runs  
   **Then** **Active → Actionable**, **Actionable → Reconciled**, and **→ Archived** transitions follow **PRD §13 ordering** (same loop as today: inactivity / open / intent / reconcile checks) and **never bypass** the existing reconciliation predicate (`Actionable` + intent/Jira snapshot equality + `compareStrings`-stable field norms per Story 3.3)

2. **Given** semantics per operator intent (UX §5 mapping — stored types are **`ManualVerifyEvent` \| `ManualDismissEvent` \| `ManualReconcileEvent`**, see migration rename from PRD underscores):  
   - **Confirm** (`ManualVerifyEvent`): equivalent to **`OverrideEvent`** — for the **target `field`**, any **open** epoch in **`Active`** becomes **`Actionable`** at the manual row’s `eventTimestamp` (scoped by `readOverrideTargetField` / payload `field`).  
   - **Ignore** (`ManualDismissEvent`): for the **matching** `epochId` + `field` + `threadId`, an **open** epoch (**`Active` or `Actionable`**) closes as **`Archived`** at that timestamp (PRD §13 “manual dismissal” path). **Do not** emit **`Reconciled`** from this event alone.  
   - **Sync to Jira** (`ManualReconcileEvent`): **must not** emit **`Reconciled` by itself** — reconciliation remains **only** when the existing `reconciled` predicate passes; the event exists for **audit / ordering** and must appear in the evaluable stream **before** later rows (e.g. a **`JiraEvent`**) that actually align snapshot vs intent.

3. **Given** an operator **`POST /api/operator/actions`** with **`epochId` / `threadId` / `field`** that does **not** correspond to a **current open** drift epoch in the **projection built from existing `event_log` rows** (unknown epoch, wrong field/thread binding, or epoch already **`Reconciled`** / **`Archived`**)  
   **When** the handler validates **before** `append`  
   **Then** the API returns **4xx** with a **stable machine error code** (e.g. `epoch_not_found`, `epoch_closed`) **without** appending a row

4. **Given** a **duplicate** `signalId` (already present in `event_log`)  
   **When** the operator retries  
   **Then** behaviour stays **idempotent**: return **`duplicate: true`** (200) per repository semantics **without** treating it as a fresh failed validation — detect via `readBySignalId` **before** epoch validation, or equivalent.

**Implements:** FR14, FR15, FR16 (override branches), PRD override + reconciliation model [Source: `_bmad-output/planning-artifacts/epics.md` Story 4.2; `_bmad-output/planning-artifacts/prd.md` §9–10, §13]

## Tasks / Subtasks

- [x] **Task 1 — Epoch projection (`epoch-projection.ts`) (AC: #1, #2)**  
  - [x] Introduce a small helper (e.g. `isManualOperatorEvent`, `applyVerifyLikeOverride`) so **`ManualVerifyEvent`** shares the **exact** **`OverrideEvent`** branch behaviour (no drift vs live). Keep **`OverrideEvent`** tests green.  
  - [x] **`ManualDismissEvent`**: locate open `OpenEpochState` for payload `field` where `buildEpochId(threadId, field, st.epochIndex) === payload.epochId`; if found and status is **`Active` or `Actionable`**, call existing **`closeEpoch(..., 'Archived', atMs)`** path; **no** standalone **`Reconciled`** transition from this event.
  - [x] **`ManualReconcileEvent`**: **no new transition kind**; ensure comments + tests prove **`Reconciled`** only from existing block. If the event would otherwise be a no-op, that is acceptable — do **not** set intent/Jira from this event type.  
  - [x] Ensure **ordering** inside the `for` loop: manual handling stays **consistent** with today’s place **before** `reduceFieldIntentVector` for the same prefix so later rows see updated open/closed state.

- [x] **Task 2 — Operator pre-append validation (`action-handler` or `lib/operator/*`) (AC: #3, #4)**  
  - [x] After auth + JSON parse, if `signalId` already exists → return **200** `{ ok, duplicate: true, action }` **without** `append` (use `EventLogRepository.readBySignalId`).  
  - [x] Else: **`readByThread(body.threadId)`**, `sortEventsForEvaluation` + **`filterEvaluableEvents`** (same as projection inputs elsewhere — Story 3.3), run **`projectDriftEpochs`** with `body.ruleVersion` and default inactivity.  
  - [x] Resolve **`DriftEpochProjectionRow`** with `epochId === body.epochId` and `field === body.field` and `threadId === body.threadId`.  
  - [x] If missing → **`409` or `400`** with `error: 'epoch_not_found'` (pick one; document).  
  - [x] If `status` is **`Reconciled` or `Archived`** → **`epoch_closed`**.  
  - [x] Optional **action-specific** gates (document in Dev Notes): e.g. **confirm** only if **`Active`**? Epic text says “illegal … closed epoch”; **dismiss** from **Active or Actionable** per PRD. If product wants **confirm** only from **Active**, add **`epoch_invalid_state`** for **Actionable + confirm**.  
  - [x] Only on success: **`append`** as today.

- [x] **Task 3 — Tests (AC: #1–#4)**  
  - [x] **Unit** (`tests/evaluation/`): extend **`epoch-projection.unit.test.ts`** (or new file) with fixtures: verify vs override parity; dismiss archives; reconcile + later Jira alignment → **Reconciled**; reconcile alone on mismatched Actionable → **stays Actionable**.  
  - [x] **Unit** operator: mock repo — unknown epoch / closed epoch → **no `append` call**, correct HTTP error mapping.  
  - [x] **Integration** (if Postgres available): thread with real rows → **reject** bad `epochId` → **`event_log` count unchanged**; happy path still appends.  
  - [x] **`npm test -- --selectProjects unit`** green; integration when `DATABASE_URL_TEST` set.

- [x] **Task 4 — Replay / parity guard**  
  - [x] Add or extend **`replay-parity.unit.test.ts`** only if a new branch risks divergence; otherwise cite **shared `projectDriftEpochs`** as sufficient and add one **parity** case where a manual row sits mid-stream.

### Review Findings

- [x] [Review][Patch] Log before returning generic 500 from operator handler [`my-next-app/lib/operator/action-handler.ts` ~240] — `processOperatorActionFromHttp` catches all errors and returns `{ status: 500, error: 'internal_error' }` without logging, which hides DB/repo failures during incidents.

## Dev Notes

### Normative sources

- PRD §9 (reconciliation log-derived), §10 (overrides), §13 state machine.  
- Story **4.1** file list: operator API + `Manual*` types.  
- Story **3.3 / 3.4**: `projectDriftEpochs`, `filterEvaluableEvents`, deterministic ordering.

### Stored event type strings (brownfield)

- Code and migrations use **`ManualVerifyEvent`**, **`ManualDismissEvent`**, **`ManualReconcileEvent`** (no underscores). Do **not** reintroduce `Manual_Verify_Event` without a migration.

### Architecture compliance

| Topic | Requirement |
|--------|-------------|
| NFR1 / FR13 | Manual branches live **inside** `projectOneThread`; replay and live share the same fold. |
| FR14 | No direct state mutation outside evaluation projection. |
| FR15 | **`Reconciled`** only via existing equality logic, not operator shortcut. |
| FR16 | **Archived** via inactivity, or dismiss manual path, without rewriting history. |

### Operator validation (implemented)

- **409** + `epoch_not_found` | `epoch_closed` | `epoch_invalid_state`.  
- **`confirm`** requires projection row **`Active`** only (`epoch_invalid_state` if **Actionable**). **`ignore` / `sync_to_jira`** allow **Active** or **Actionable** (closed rows caught by **`epoch_closed`**).  
- Duplicate **`signalId`**: **`readBySignalId`** first (lowercased), **200** + **`duplicate: true`** + existing **`ingestSeq`**.

### Files to update (expected)

| Path | Role |
|------|------|
| `my-next-app/lib/evaluation/epoch-projection.ts` | Manual event transitions |
| `my-next-app/lib/operator/action-handler.ts` | Pre-append projection validation + duplicate short-circuit |
| `my-next-app/tests/evaluation/epoch-projection.unit.test.ts` | New cases |
| `my-next-app/tests/operator/action-handler.unit.test.ts` | Domain errors + duplicate ordering |
| `my-next-app/tests/ingestion/operator-actions.integration.test.ts` | Optional DB-backed rejections |

## Dev Agent Record

### Agent Model Used

Composer (Cursor)

### Debug Log References

(none)

### Completion Notes List

- `epoch-projection`: `applyVerifyLikeOverride` for `OverrideEvent` + `ManualVerifyEvent`; `applyManualDismiss` archives matching open epoch; `ManualReconcileEvent` documented no-op for transitions; exported `DEFAULT_DRIFT_INACTIVITY_MS`, `readManualDismissEpochId`.
- `action-handler`: `validateOpenEpochForOperatorAction` + `readBySignalId` duplicate short-circuit; **409** domain errors.
- Unit: **125** passed; integration not run in this environment (`DATABASE_URL_TEST`).

### File List

- `my-next-app/lib/evaluation/epoch-projection.ts`
- `my-next-app/lib/operator/action-handler.ts`
- `my-next-app/tests/evaluation/epoch-projection.unit.test.ts`
- `my-next-app/tests/evaluation/replay-parity.unit.test.ts`
- `my-next-app/tests/operator/action-handler.unit.test.ts`
- `my-next-app/tests/ingestion/operator-actions.integration.test.ts`

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-12 | create-story (CS) | Story 4.2 from epics + PRD + codebase (`Manual*Event`, epoch-projection, operator handler) |
| 2026-05-12 | dev-story | Implemented 4.2 projection + operator validation + tests |

## Story completion status

- **Status:** `done`  
- **Note:** Run `npm run test:integration` with Postgres for full verification.
