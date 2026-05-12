# Story 5.1: Drift inbox and card layout

Status: review

## Story

As a **busy coordinator**,
I want **a card-based drift inbox with severity and actions**,
So that **I can triage without reading logs**.

## Acceptance Criteria

1. **Given** projection API returns active drifts  
   **When** inbox loads  
   **Then** each drift renders as a card with title, summary, severity pill, and suggested action consistent with UX spec

2. **Given** internal state values from API  
   **When** rendered  
   **Then** only mapped user-facing labels appear in default view (no Epoch/Signal/Merkle terms)

3. **Given** keyboard users  
   **When** navigating cards  
   **Then** focus order and activation targets are accessible per UX-DR7/UX-DR10 guidance

**Implements:** FR19, UX-DR1, UX-DR2, UX-DR7  
**Sources:** `_bmad-output/planning-artifacts/epics.md` Story 5.1; `ux-design-front-end-spec.md` §2, §6.

## Tasks / Subtasks

- [x] **Task 1 — Inbox projection + API**  
  - [x] Add repository helper to list recent distinct `thread_id` values (bounded).  
  - [x] For each thread: `readByThread` → `sortEventsForEvaluation` + `filterEvaluableEvents` → `projectDriftEpochs`; collect epochs with `status` **`Active`** or **`Actionable`**.  
  - [x] Map rows to **JSON DTOs** with human title, summary, severity (`low` | `medium` | `high`), suggested action, and **UX-DR7** lifecycle label only (no internal jargon in default fields).  
  - [x] Expose **GET** `/api/drifts/inbox` with `ruleVersion` + limits as query params; stable JSON shape for the UI.

- [x] **Task 2 — Inbox page + cards**  
  - [x] Replace default Next landing with Drift Inbox: load drifts on server (`force-dynamic`), render **card** layout (not a table).  
  - [x] Severity as visual **pill**; plain-language suggested action; keyboard-focusable **Link** activation target per card. Stub detail route until Story 5.2.  
  - [x] No `Epoch` / `Signal` / `Merkle` / raw `epochId` in visible copy (id only in URL).

- [x] **Task 3 — Tests**  
  - [x] Unit tests for **severity mapping**, **label mapping**, and **DTO building** from fixture `DriftEpochProjectionRow` + Jira key.  
  - [x] `npm test -- --selectProjects unit` green.

## Dev Notes

- **Severity (MVP):** derive from `epochConfidence` bands (document thresholds in code comments).  
- **Jira key:** resolve from evaluable stream (latest non-null `jiraId` on canonical events), not from epoch row alone.  
- **`ruleVersion`:** default aligned with fixtures (`weve-rules-1`) or env if present.  
- **Files (expected):** `lib/drift/*`, `lib/db/event-log/repository.ts`, `app/api/drifts/inbox/route.ts`, `app/page.tsx`, optional `app/components/*`, `app/drifts/[epochId]/page.tsx` stub, `tests/drift/*.test.ts`.

## Dev Agent Record

### Agent Model Used

Composer (Cursor)

### Debug Log References

(none)

### Completion Notes List

- Inbox builds from disposable `projectDriftEpochs` over evaluable streams per thread; `listThreadIdsByRecentActivity` bounds DB scan.  
- Home page is a server component (`dynamic = force-dynamic`); GET `/api/drifts/inbox` remains for API clients / future realtime.  
- `tryInactivity` in `epoch-projection` no longer takes an unused parameter (lint).

### File List

- `my-next-app/lib/drift/inbox-types.ts`
- `my-next-app/lib/drift/inbox-mapper.ts`
- `my-next-app/lib/drift/load-active-drifts.ts`
- `my-next-app/lib/db/event-log/repository.ts`
- `my-next-app/lib/evaluation/epoch-projection.ts`
- `my-next-app/app/api/drifts/inbox/route.ts`
- `my-next-app/app/components/DriftInbox.tsx`
- `my-next-app/app/page.tsx`
- `my-next-app/app/drifts/[epochId]/page.tsx`
- `my-next-app/tests/drift/inbox-mapper.unit.test.ts`

### Review Findings

- [x] [Review][Decision] `resolveJiraKeyFromEvents` returns `'—'` sentinel for no-jira-key — resolved: return empty string; `buildDriftInboxItem` renders fallback title [inbox-mapper.ts]
- [x] [Review][Patch] `fieldToDisplayName` default branch returns raw `FieldKey` — leaks internal identifiers into user-facing card title; violates AC2 / Task 2 constraint [inbox-mapper.ts]
- [x] [Review][Patch] `aria-labelledby` uses array index not stable `d.id` — IDs desync under any list re-order or filter [DriftInbox.tsx]
- [x] [Review][Patch] No per-thread error isolation — single failing `readByThread` or `projectDriftEpochs` aborts entire inbox load [load-active-drifts.ts]
- [x] [Review][Patch] `threadLimit` default `50` hardcoded in two files — extract to a shared constant alongside `DEFAULT_INBOX_RULE_VERSION` [load-active-drifts.ts, route.ts]
- [x] [Review][Patch] `ruleVersion` query param has no length/format validation — unbounded caller-controlled string forwarded into epoch projection [route.ts]
- [x] [Review][Patch] Severity boundary values `0.85` / `0.65` untested at exact thresholds — off-by-one on `>=` vs `>` is undetectable [tests/drift/inbox-mapper.unit.test.ts]
- [x] [Review][Patch] `resolveJiraKeyFromEvents` all-null events path untested — em-dash sentinel card title never exercised [tests/drift/inbox-mapper.unit.test.ts]
- [x] [Review][Patch] Error banner and card list render simultaneously when `error !== null && drifts.length > 0` — contradictory UI state [DriftInbox.tsx]
- [x] [Review][Patch] `confidence` NaN / out-of-range / `row.epochConfidence` potentially undefined — no input guard in `severityFromEpochConfidence` [inbox-mapper.ts]
- [x] [Review][Patch] `row.lastTransitionAtMs` undefined/NaN produces non-deterministic sort comparator [load-active-drifts.ts]
- [x] [Review][Patch] Non-integer float (e.g. `1.5`) passes `Number.isFinite` guard as `limit` — should require integer [repository.ts:listThreadIdsByRecentActivity]
- [x] [Review][Patch] `d.id` empty string produces duplicate React keys and broken href `/drifts/` [DriftInbox.tsx]
- [x] [Review][Patch] Link activation targets not individually named — identical "Review update"/"Sync with Jira" text across N cards violates AC3 / UX-DR10 [DriftInbox.tsx]
- [x] [Review][Patch] Severity threshold constants `0.85` / `0.65` have no explanatory code comments — explicit Dev Notes requirement [inbox-mapper.ts:severityFromEpochConfidence]
- [x] [Review][Patch] `ruleVersion` default ignores env var override — explicit Dev Notes requirement ("or env if present") [route.ts, page.tsx]
- [x] [Review][Defer] N+1 query pattern — 50 sequential `readByThread` calls on every inbox load [load-active-drifts.ts] — deferred, MVP scope
- [x] [Review][Defer] No cap on total inbox items emitted — `threadLimit` caps threads scanned, not epochs returned [load-active-drifts.ts] — deferred, scalability concern
- [x] [Review][Defer] Silent defaults in `statusToDriftLabel` / `suggestedActionForDrift` for unrecognised `EpochStatus` — no TypeScript exhaustiveness check [inbox-mapper.ts] — deferred, pre-existing pattern
- [x] [Review][Defer] `EventLogRepository` implicit Prisma singleton, no DI — pre-existing pattern (also noted in 4.1 defer) [route.ts, page.tsx] — deferred, pre-existing

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-11 | dev-story | Story 5.1 created; implementation started |
| 2026-05-11 | dev-story | Drift inbox UI + API + mapper tests; sprint → review |
| 2026-05-11 | code-review | All 16 patches applied (incl. D1 resolved); 4 deferred; status → done |

## Story completion status

- **Status:** `done`
