# Story 5.2: Narrative drift detail and evidence disclosure

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As an **investigator**,
I want **the story-form detail view and collapsible evidence**,
So that **I understand mismatches without forensic training**.

## Acceptance Criteria

1. **Given** a selected drift  
   **When** detail opens  
   **Then** sections follow **What Happened → What Slack Suggested → What Jira Shows → Why WEVE Flagged** ordering (UX-DR3)

2. **Given** evidence collapsed  
   **When** user expands  
   **Then** chat-style rendering shows **highlighted intent phrases** and **strength badges** (“Strong signal” / “Weak signal”) **without numeric confidence** in the default view (UX-DR4, UX-DR5)

3. **Given** forensic mode flag (internal or power user)  
   **When** enabled  
   **Then** **additional technical fields** become available **without polluting** the default layout (UX spec §1.2 Layer 3 / Story AC)

**Implements:** FR19, UX-DR3, UX-DR4, UX-DR5  
**Sources:** `_bmad-output/planning-artifacts/epics.md` Story 5.2; `_bmad-output/planning-artifacts/ux-design-front-end-spec.md` §1.2, §3, §4, §6.

## Tasks / Subtasks

- [x] **Task 1 — Epoch id + detail data path (AC: #1 foundation)**  
  - [x] Add **`parseEpochId`** (and optional **`formatEpochId` re-export**) in `lib/drift/` — `buildEpochId` format is ``${threadId}::${field}::${epochIndex}`` [Source: `my-next-app/lib/evaluation/epoch-types.ts`]. Parse **from the right**: `epochIndex` = last segment, `field` = second-to-last, `threadId` = remainder joined with `::` (supports thread ids that contain `::` if ever introduced).  
  - [x] Add **GET** `/api/drifts/detail` (or equivalent App Router handler) accepting **`epochId`** + **`ruleVersion`** (default: reuse `DEFAULT_INBOX_RULE_VERSION` from `inbox-mapper.ts` or env override pattern from Story 5.1). Return **404** with stable code when epoch cannot be resolved or thread is unknown.  
  - [x] Load **`readByThread(threadId)`** → **`sortEventsForEvaluation`** + **`filterEvaluableEvents`** → **`projectDriftEpochs`**; locate **`DriftEpochProjectionRow`** matching `epochId`. If row is missing (stale bookmark), 404.

- [x] **Task 2 — Narrative DTO (AC: #1)**  
  - [x] Pure module (e.g. `lib/drift/drift-detail-narrative.ts`) building **`sections`** with the **four** headings and plain-language copy — **no** `Epoch` / `Signal` / `Merkle` / `vector` in default strings.  
  - [x] **What Happened:** one short paragraph from field + intent vs Jira snapshot + issue key.  
  - [x] **What Slack Suggested:** primary supporting phrase(s) using existing **`extractSlackFieldCandidates`** / thread slack text heuristics [`slack-field-extract.ts`] — not raw JSON.  
  - [x] **What Jira Shows:** human-readable value from row / `latestJiraFieldSnapshot` pattern as needed [`jira-field-snapshot.ts`].  
  - [x] **Why WEVE Flagged:** template grounded in **deterministic** facts only (e.g. mismatch + relative ordering), no LLM. Cite in Dev Notes that NFR1 forbids nondeterministic copy.

- [x] **Task 3 — Evidence panel (AC: #2)**  
  - [x] Build **evidence list** from evaluable **`SlackSignalEvent`** rows on the thread relevant to the drift (MVP rule: include slack rows whose `extractSlackFieldCandidates(text)[field]` is defined **or** chronological slack messages **up to** the row’s `lastTransitionAtMs` — **pick one rule, document it**, stay deterministic).  
  - [x] Collapsed by default: control labelled like **“View supporting evidence (N messages)”** (UX-DR4). Expanded: **chat-style** bubbles (avatar placeholder ok), **markup** wrapping the intent-bearing substring per field extraction, **badge** mapped from per-event confidence via **`defaultConfidenceResolver`** [`confidence.ts`]: e.g. `>= 0.8` → “Strong signal”, else “Weak signal” — **no** `0.85` printed.

- [x] **Task 4 — Detail route + forensic mode (AC: #3)**  
  - [x] Replace stub **`app/drifts/[epochId]/page.tsx`** with server component: decode `epochId` param (`decodeURIComponent`), fetch detail payload (inline data loader or internal fetch — **prefer direct lib call** in RSC to avoid double hop).  
  - [x] Forensic mode: **`?forensic=1`** (or `1|true` — document). When on, render **secondary** `<details>` / muted panel with **technical** fields: canonical `epochId`, `threadId`, `field`, `epochIndex`, internal status enum, **optional** numeric confidence for row + per slack event. Default layout must stay clean when flag off.

- [x] **Task 5 — Accessibility (AC: #1–#3)**  
  - [x] Landmark structure: **`<main>`**, section headings **`<h2>`** in order, evidence toggle **`button`** with **`aria-expanded`** or **`<details>`** with visible label.  
  - [x] Ensure **focus order**: narrative → evidence control → forensic details (if open).

- [x] **Task 6 — Tests**  
  - [x] **Unit:** `parseEpochId` round-trip with `buildEpochId`; narrative builder golden strings for a small fixture event list; strength badge threshold tests.  
  - [x] **`npm test -- --selectProjects unit`** green.

## Dev Notes

### Normative UX

- **front-end-spec §3** — narrative section order is fixed.  
- **§4** — evidence is progressive disclosure; **not** a raw event log table in default view.  
- **§6** — internal lifecycle labels for status chips if shown: map via existing **`statusToDriftLabel`** [`inbox-mapper.ts`]; do not expose new jargon.

### Architecture / determinism

- **Disposable projection** only — detail view must **never** imply a separate writable “drift store” [PRD FR11 / architecture].  
- **NFR1:** narrative and badge mapping must be **pure functions** of canonical events + `ruleVersion` (same inputs as inbox / replay).

### Reuse (do not reinvent)

| Capability | Where |
|------------|--------|
| Evaluable stream | `filterEvaluableEvents`, `sortEventsForEvaluation` |
| Epoch rows | `projectDriftEpochs` |
| Field extraction | `extractSlackFieldCandidates` |
| Jira snapshot | `latestJiraFieldSnapshot`, `jira-field-extract` if needed |
| Confidence | `defaultConfidenceResolver` |
| Issue key | `resolveJiraKeyFromEvents` pattern from inbox |

### Previous story (5.1) intelligence

- Inbox links to **`/drifts/${encodeURIComponent(epochId)}`** — detail page **must** accept that encoding.  
- Story 5.1 hardened **`severityFromEpochConfidence`**, **`resolveJiraKeyFromEvents`** (empty string), **`fieldToDisplayName`**, partial error isolation patterns — align detail API with the same defaults (`DEFAULT_THREAD_LIMIT` not required for single-thread load).  
- Follow **RSC + `dynamic = 'force-dynamic'`** where DB reads occur (match `app/page.tsx`).

### Guardrails

- **404 vs 410:** closed epochs (**Reconciled** / **Archived**) may still be viewable for audit — product choice: Story can **show** with label “Closed” / “Resolved” or 404; **document choice** in implementation and AC notes. Default recommendation: **render** with muted lifecycle label if row exists in projection; if absent, 404.  
- **Operator secrets:** detail endpoint is **read-only** — no `OPERATOR_API_SECRET`; optional future `read` auth out of scope.

### File structure (expected)

| Path | Role |
|------|------|
| `my-next-app/lib/drift/epoch-id.ts` | Parse/split epoch id |
| `my-next-app/lib/drift/drift-detail-types.ts` | DTOs for API + UI |
| `my-next-app/lib/drift/drift-detail-narrative.ts` | Pure narrative + evidence model |
| `my-next-app/lib/drift/load-drift-detail.ts` | DB + projection orchestration |
| `my-next-app/app/api/drifts/detail/route.ts` | GET JSON for clients / optional |
| `my-next-app/app/drifts/[epochId]/page.tsx` | Narrative UI |
| `my-next-app/app/components/DriftDetailView.tsx` | Presentational split if needed |
| `my-next-app/tests/drift/*.unit.test.ts` | New tests |

### References

- [Source: `_bmad-output/planning-artifacts/ux-design-front-end-spec.md` §1.2, §3–§4, §6]  
- [Source: `_bmad-output/planning-artifacts/epics.md` Epic 5 Story 5.2]  
- [Source: `my-next-app/lib/evaluation/epoch-types.ts` — `buildEpochId`]  
- [Source: `my-next-app/lib/drift/inbox-mapper.ts` — label/severity reuse]

## Dev Agent Record

### Agent Model Used

Composer (Cursor)

### Debug Log References

(none)

### Completion Notes List

- Implemented `parseEpochId` / `formatEpochId`, `loadDriftDetail`, deterministic narrative + slack evidence (all evaluable `SlackSignalEvent` with `event_timestamp <= row.lastTransitionAtMs`; see `EVIDENCE_TIME_CUTOFF_DOC` in `drift-detail-narrative.ts`), `signalStrengthLabel` at **0.8** threshold, `GET /api/drifts/detail`, RSC detail page + `DriftDetailView`, forensic via `?forensic=1` or `true`, optional `ruleVersion` query (same cap as inbox). Closed epochs (`Reconciled`/`Archived`) still render with UX status label; missing projection row or invalid id → 404.

### File List

- `my-next-app/lib/drift/epoch-id.ts`
- `my-next-app/lib/drift/drift-detail-types.ts`
- `my-next-app/lib/drift/drift-detail-narrative.ts`
- `my-next-app/lib/drift/load-drift-detail.ts`
- `my-next-app/app/api/drifts/detail/route.ts`
- `my-next-app/app/components/DriftDetailView.tsx`
- `my-next-app/app/drifts/[epochId]/page.tsx`
- `my-next-app/tests/drift/epoch-id.unit.test.ts`
- `my-next-app/tests/drift/drift-detail-narrative.unit.test.ts`

### Review Findings

- [x] [Review][Decision] Zero-content Slack events included as "(empty message)" in evidence — resolved: filter empty-text events; `buildSlackEvidenceItems` now skips events where `text.trim().length === 0` [drift-detail-narrative.ts]
- [x] [Review][Decision] Section heading casing "Why WEVE flagged this" vs AC1 "Why WEVE Flagged" — resolved: keep "Why WEVE flagged this" (natural English; AC label is shorthand)
- [x] [Review][Patch] Empty `threadId` accepted by `parseEpochId` — fixed: null guard added after threadId extraction [epoch-id.ts:17]
- [x] [Review][Patch] `NarrativeSectionDto.heading` JSDoc says "stable heading key; UI maps to display string" but values are already English display strings — fixed: corrected JSDoc [drift-detail-types.ts:6]
- [x] [Review][Patch] `timeLabel` used verbatim as HTML `dateTime` attribute — fixed: added `timeIso: string` (ISO 8601) to DTO; `<time>` now uses `timeIso` for `dateTime`, `timeLabel` for display [DriftDetailView.tsx:41]
- [x] [Review][Patch] `MAX_RULE_VERSION_LEN = 64` duplicated in both `route.ts` and `page.tsx` — fixed: extracted to `lib/drift/drift-api-constants.ts` [route.ts:7, page.tsx:7]
- [x] [Review][Patch] `ruleVersion` query param has only length check, no character-class validation — fixed: `RULE_VERSION_PATTERN` allowlist check added [route.ts:17, page.tsx:26]
- [x] [Review][Patch] All thrown exceptions in `page.tsx` map to `notFound()` (HTTP 404) — fixed: infra errors now rethrow to error boundary; only `result.ok === false` calls `notFound()` [page.tsx]
- [x] [Review][Patch] `EVIDENCE_TIME_CUTOFF_DOC` exported as a runtime string constant — fixed: removed export, converted to JSDoc on `buildSlackEvidenceItems` [drift-detail-narrative.ts:11]
- [x] [Review][Patch] Test helpers spread `...partial` last — fixed: `eventType` and `payload` moved after spread so they cannot be overridden [tests/drift/drift-detail-narrative.unit.test.ts]
- [x] [Review][Patch] `slackBubbleContent` uses case-sensitive `indexOf` for highlighting — fixed: now uses `toLowerCase()` on both sides for case-insensitive match [DriftDetailView.tsx:11]
- [x] [Review][Patch] Invalid `Date` crashes `formatUtcCompact` — fixed: `!Number.isFinite(getTime())` guard skips invalid-dated events in both `collectSlackFieldPhrases` and `buildSlackEvidenceItems` [drift-detail-narrative.ts]
- [x] [Review][Patch] Invalid `Date` bypasses time boundary — fixed: same invalid-date guard applies before time comparison [drift-detail-narrative.ts]
- [x] [Review][Patch] `row.jiraValue` being `undefined` (not null) renders literal `"undefined"` in narrative text — fixed: changed `!== null` to `!= null` [drift-detail-narrative.ts:57]
- [x] [Review][Patch] `row.lastTransitionAtMs` NaN/undefined passes all events through time filter — fixed: `Number.isFinite` guard; falls back to `Infinity` (open window) if invalid [drift-detail-narrative.ts:60]
- [x] [Review][Patch] `new URL(req.url)` outside try-catch — fixed: wrapped in try-catch; returns 400 on malformed URL [route.ts:10]
- [x] [Review][Patch] `decodeURIComponent(rawParam)` uncaught — fixed: wrapped in try-catch; calls `notFound()` on `URIError` [page.tsx:22]
- [x] [Review][Patch] `sp.ruleVersion?.trim()` — fixed: `resolveStringParam` helper handles both `string` and `string[]` [page.tsx:27]
- [x] [Review][Patch] API route `app/api/drifts/detail/route.ts` missing `export const dynamic = 'force-dynamic'` — fixed: added [route.ts]
- [x] [Review][Defer] `DriftDetailPayload` redundates `field` and `internalStatus` from `row.*` — design choice, values can silently diverge if row is patched separately; deferred, pre-existing
- [x] [Review][Defer] Narrative copy strings hardcoded inline in `buildNarrativeSections` — product name and headings embedded in logic; pre-existing pattern, deferred, pre-existing
- [x] [Review][Defer] `new EventLogRepository()` without injection in `loadDriftDetail` — pre-existing arch pattern noted in prior stories, deferred, pre-existing
- [x] [Review][Defer] Forensic mode accessible to any unauthenticated user via `?forensic=1` — spec notes future read auth is out of scope for this story, deferred, pre-existing
- [x] [Review][Defer] `formatEpochId` alias for `buildEpochId` creates dual names for same function — DRY surface concern, low runtime risk, deferred, pre-existing

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-12 | create-story | Story 5.2 context file; sprint → ready-for-dev |
| 2026-05-12 | dev-story | Narrative detail, evidence disclosure, forensic mode, API + tests |

## Story completion status

- **Status:** `done`
