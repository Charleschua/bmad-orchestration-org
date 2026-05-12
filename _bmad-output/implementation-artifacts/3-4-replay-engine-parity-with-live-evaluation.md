# Story 3.4: Replay engine parity with live evaluation

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As an auditor,
I want replay outputs identical to live for the same cutoff,
so that forensic fidelity holds.

## Acceptance Criteria

1. **Given** a frozen event log fixture and fixed `rule_version`  
   **When** live evaluation streaming mode is simulated versus replay runner  
   **Then** epoch sets, intents, and projection snapshots at selected checkpoints are identical (automated parity test harness)

2. **Given** watermark configuration for live-only delay tolerance  
   **When** replay runs  
   **Then** watermark is ignored and deterministic ordering unchanged

## Tasks / Subtasks

- [x] Task 1 — Shared evaluation surface (AC: #1, #2)  
  - [x] Introduce a **single code path** for deriving evaluation outputs from an ordered evaluable stream: reuse `sortEventsForEvaluation` → `filterEvaluableEvents` → `reduceFieldIntentVector` / `projectDriftEpochs` (and any future shared helper) so “live” and “replay” cannot silently diverge. Prefer one exported function (e.g. `evaluateProjectionFromStream` or extend `projectDriftEpochs` options) rather than duplicating fold logic.  
  - [x] Define a **serializable snapshot** type at each checkpoint: at minimum **epoch projection** (`EpochProjectionResult`) plus **per-thread field intent vectors** where needed for parity (use `reduceFieldIntentVector` on the same evaluable thread slice as epoch logic). Document ordering of keys in snapshot objects used for `JSON.stringify` comparison in tests.

- [x] Task 2 — Live simulation vs replay semantics (AC: #1, #2)  
  - [x] **Replay runner:** `rule_version` fixed; processes the full evaluable event set (or explicit prefix in evaluation order); **no watermark**; no `Date.now()` or env — aligns with PRD §8 and architecture §8.  
  - [x] **Live streaming simulation:** advance through the fixed fixture in **evaluation order** (after quarantine filter): for checkpoint `k`, take the first `k` evaluable events (or prefix by `event_timestamp`/`signal_id` cursor — pick one strategy and document it), run the same evaluation function as replay. Final checkpoint must equal replay on the full stream.  
  - [x] **Watermark (FR12 / PRD §8):** implement an explicit optional transform (e.g. `applyIngestionWatermark(events, { watermarkMs, asOfTimestampMs })`) that removes or excludes events not yet “visible” to live ingestion at `asOfTimestampMs`. **Replay entry point must accept watermark options for API symmetry but ignore them** (no-op or documented branch) so AC2 holds and tests prove it.  
  - [x] Ensure **deterministic ordering is unchanged** inside the visible set: watermark only filters membership, never reorders; sort remains `event_timestamp` ASC, `signal_id` ASC (match `compareEventsForEvaluationOrder`).

- [x] Task 3 — Automated parity harness (AC: #1)  
  - [x] Add `my-next-app/tests/evaluation/replay-parity.unit.test.ts` (or adjacent name): build **synthetic `CanonicalEvent[]`** fixtures spanning multiple `thread_id`s, quarantine + anchor link, and epoch open/reconcile/archive paths (reuse patterns from `epoch-projection.unit.test.ts`).  
  - [x] For each checkpoint: compute snapshot **live-sim** vs **replay on same visible prefix** → deep equality (stable-sorted maps/arrays if needed).  
  - [x] Include at least one case where **watermark > 0** changes which events appear in live sim at an intermediate checkpoint, but **replay full log with watermark ignored** still matches **replay without watermark options**; and at a late `asOfTimestampMs`, live-with-watermark catches up and matches full replay snapshot.  
  - [x] Add assertion comment citing **NFR1 / FR13**: same ordered applicable events + `rule_version` ⇒ identical derived outputs.

- [x] Task 4 — Documentation in code (AC: #2)  
  - [x] Module-level doc (e.g. on new `live-replay.ts` or `evaluation-snapshot.ts`) stating architecture §8 / PRD §8 rules: replay forbids external calls; watermark live-only; ordering rules.

## Dev Notes

### Normative sources

- PRD §8 Evaluation vs Replay Contract; §16 System Law.  
- Architecture §3 (ordering), §8 Replay Engine, §14 System Guarantees.  
- Epics Story 3.4 — FR12, FR13, NFR2.

### Technical requirements (guardrails)

- **No second reducer:** Intent vectors and epochs must come from existing `my-next-app/lib/evaluation/*` implementations — wrap orchestration only.  
- **Quarantine:** Always apply `filterEvaluableEvents` after `sortEventsForEvaluation` on the event set passed to projection/intent (same order as Story 3.3).  
- **Rule version:** Thread `ruleVersion` / filter contract unchanged from 3.1 (`reduceFieldIntentVector` / epoch projection).  
- **Thread partition:** `projectDriftEpochs` already partitions by `threadId`; parity snapshots may be per-thread or merged map — tests must be deterministic.

### Architecture compliance

| Topic | Requirement |
|--------|----------------|
| Replay vs live | Same pure fold; replay ignores watermark and uses full log (or stated prefix). |
| Ordering | `event_timestamp` then `signal_id`; ingestion order irrelevant. |
| External I/O | None in evaluation path (already true for projection). |

### Library / stack

- TypeScript, existing Jest **unit** project (`npm test -- --selectProjects unit` from `my-next-app/`), patterns from `tests/evaluation/epoch-projection.unit.test.ts`.  
- No new runtime dependencies unless strictly necessary; prefer pure functions.

### File structure

- New helpers under `my-next-app/lib/evaluation/` (e.g. `watermark.ts`, `evaluation-snapshot.ts`, or a single `live-vs-replay.ts`).  
- Tests under `my-next-app/tests/evaluation/`.  
- **UPDATE** (not replace) any barrel/index files only if the repo already uses them for evaluation exports — otherwise direct imports as elsewhere.

### Testing requirements

- All new behavior covered by unit tests; no requirement for Postgres in this story unless extending integration tests for `readByThread` (optional stretch — not required for AC).  
- Run: `cd my-next-app && npm test -- --selectProjects unit`.

### Previous story intelligence (3.3)

- **`projectDriftEpochs`** in `epoch-projection.ts` is the canonical epoch + transition fold; extend via options or wrapper, do not fork inner `projectOneThread` logic.  
- **`latestJiraFieldSnapshot`**, **`reduceFieldIntentVector`**, **`sortEventsForEvaluation`**, **`filterEvaluableEvents`** are the established pipeline.  
- Review fixes in 3.3 (Actionable→Reconciled guard, `nowRef` for inactivity, deterministic `signalId` compare) must remain intact — parity tests act as regression for these.  
- **OverrideEvent** semantics are still partial until Epic 4 — use minimal override rows consistent with existing epoch tests.

### Git intelligence

- Repository history is minimal (bootstrap + initial commit); rely on **story 3.3 file list** and prior implementation artifacts for conventions.

### Latest technical notes

- Jest deep equality: for object snapshots, sort keys or compare normalized structures to avoid Map ordering issues (`projectDriftEpochs` already returns sorted `epochs`; merge multi-thread maps explicitly in harness).

### Project context reference

- No `project-context.md` found in repo; follow patterns in `my-next-app/lib/evaluation/` and Story 3.3 artifact.

## Dev Agent Record

### Agent Model Used

Composer (Cursor)

### Debug Log References

(none)

### Completion Notes List

- Added `applyIngestionWatermark` (membership filter after global sort; no reorder) and `live-vs-replay.ts` orchestration: `buildEvaluableEventStream`, `evaluateForensicSnapshot`, `listEvaluableEventsInOrder`. Replay mode drops watermark options; live applies watermark before quarantine filter.
- Parity harness: prefix checkpoints vs full stream, replay ignores watermark props, live watermark intermediate vs catch-up, multi-thread quarantine fixture. `npm test -- --selectProjects unit`: 92 passed.

### Review Findings

**[Review][Patch] P1 — `localeCompare` without locale in `intentVectorsForEvaluableStream`** `[x]`  
Replaced `a.localeCompare(b)` with `a > b ? 1 : a < b ? -1 : 0` for deterministic byte-level threadId ordering in `live-vs-replay.ts`.

**[Review][Patch] P2 — Test 4 was a determinism tautology (both branches `evaluationMode: 'replay'`)** `[x]`  
Rewrote test 4 to compare `evaluationMode: 'live'` vs `evaluationMode: 'replay'` at every prefix checkpoint of the quarantine+anchor-link stream, fulfilling AC1 spec requirement for that fixture type.

### File List

- `my-next-app/lib/evaluation/watermark.ts`
- `my-next-app/lib/evaluation/live-vs-replay.ts`
- `my-next-app/tests/evaluation/replay-parity.unit.test.ts`

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-11 | create-story | Initial story from epics + PRD + architecture |
| 2026-05-11 | dev-story | Implemented forensic snapshot + watermark + unit parity harness (Story 3.4) |

## Story completion status

- **Status:** `done`  
- **Note:** Implementation complete; 2 patches applied during code review; unit suite green (92/92).
