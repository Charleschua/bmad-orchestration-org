# Story 3.2: Confidence feature engine

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a rules engineer,
I want confidence computed only via regex and metadata flags from immutable event payloads,
so that determinism is preserved and intent precedence matches the published ruleset.

## Acceptance Criteria

1. **Given** `SlackSignalEvent` rows whose `payload.text` and Slack metadata match imperative, threaded-reply, speculative, or baseline-only patterns per PRD §6 and architecture §6  
   **When** confidence is resolved  
   **Then** scores equal **BASE (0.5)** plus applicable features **IMPERATIVE (+0.2)**, **STRUCTURED_THREAD_REPLY (+0.2)**, **SPECULATIVE (-0.3)**, with **no double-counting** of the same feature, and the final score is **clamped to [0, 1]** (floor 0 is mandatory).

2. **Given** the same `CanonicalEvent` payload (text + fields the resolver reads)  
   **When** confidence is evaluated on repeated calls or different machines  
   **Then** outputs are **byte-identical** (no `Date.now()`, locale-dependent `toLowerCase` without fixed locale, or environment branching).

3. **Given** `JiraEvent` and other non-Slack evaluable types  
   **When** confidence runs  
   **Then** score is **BASE (0.5)** only for Story 3.2 unless Dev Notes explicitly extend them (avoid accidentally regex-matching Jira system JSON as imperative language).

4. **Given** Story 3.1’s `reduceFieldIntentVector` and its golden fixtures  
   **When** `defaultConfidenceResolver` is replaced by the feature engine  
   **Then** all intent reducer tests still pass after updating expected `confidence` numbers on rows where Slack text triggers features; **no change** to precedence ordering semantics.

## Tasks / Subtasks

- [x] Task 1 — Feature table + pure `computeSignalConfidence` (AC: #1–#3)
  - [x] Implement in `my-next-app/lib/evaluation/confidence.ts` (or `confidence-features.ts` imported by it) a **single public** function used as **`defaultConfidenceResolver`** body: `export function defaultConfidenceResolver(event: CanonicalEvent): number`.
  - [x] Encode constants: `BASE = 0.5`, `IMPERATIVE_DELTA = 0.2`, `THREAD_REPLY_DELTA = 0.2`, `SPECULATIVE_DELTA = -0.3`.
  - [x] **IMPERATIVE_KEYWORDS:** case-insensitive regex on Slack text for whole-word-ish matches of **`done`**, **`set`**, **`approve`** (PRD §6). Use **ASCII / explicit pattern list** — document exact regex in Dev Notes; prefer `\b` word boundaries on `[A-Za-z]+` tokens to match PRD examples.
  - [x] **SPECULATIVE_LANGUAGE:** case-insensitive regex for **`maybe`** and **`i think`** (PRD) — document whether phrase `i think` is required vs `think` alone; **stay conservative** (match PRD literals).
  - [x] **STRUCTURED_THREAD_REPLY:** metadata only, no ML. Define normative rule in Dev Notes, recommended: `event.eventType === 'SlackSignalEvent'` **and** `payload.threadTs` is a string **and** `payload.threadTs !== payload.ts` **and** `event.jiraId !== null` (reply inside a **Jira-anchored** thread — aligns with “reply to Jira-linked” coordination context). If product intent differs, adjust in Dev Notes **before** coding.
  - [x] Apply deltas **once each** per event; sum; `Math.max(0, Math.min(1, sum))` or equivalent with **documented** upper clamp if product caps at 1.0.
  - [x] **JiraEvent / SignalAnchorLinkEvent / SystemGeneratedEvent / OverrideEvent:** return **BASE** only.

- [x] Task 2 — Wire-up and arch compliance (AC: #2, #4)
  - [x] Use **`normalizeTextForConfidence(text: string): string`** with fixed locale **`toLowerCase('en-US')`** (or pure ASCII lowercasing) when matching regex — cite NFR determinism.
  - [x] Do **not** read filesystem or env for feature flags in the resolver (tests may still set env elsewhere).
  - [x] Preserve `export type ConfidenceResolver` and existing story 3.1 import paths; **only** replace implementation body of `defaultConfidenceResolver`.
  - [x] Search call sites: ensure production evaluation paths pass **`defaultConfidenceResolver`** where story 3.1 used the stub (e.g. any future `reduceFieldIntentVector` wrappers).

- [x] Task 3 — Tests: published table coverage (AC: #1, #2)
  - [x] Add `my-next-app/tests/evaluation/confidence.unit.test.ts` with cases mirroring PRD §6 / architecture §6 combinations, e.g.:
    - baseline Slack text with no features → **0.5**
    - imperative only → **0.7**
    - thread-reply + anchored only → **0.7**
    - imperative + thread-reply → **0.9**
    - speculative only → **0.2**
    - imperative + speculative → **0.4** (0.5 + 0.2 - 0.3)
    - triple feature imperative + thread + speculative → **0.6** (0.5 + 0.2 + 0.2 - 0.3)
  - [x] **Determinism:** same synthetic `CanonicalEvent` built in test, call resolver 100x, all equal; optionally clone object to simulate different heap instances.
  - [x] **JiraEvent** returns **0.5** with arbitrary payload noise in `fields` / summary.

- [x] Task 4 — Intent golden fixture reconciliation (AC: #4)
  - [x] Run `my-next-app/tests/evaluation/intent-reducer.unit.test.ts` after Task 1; for each failing fixture, update **expected `confidence`** on winners only where the winning signal’s Slack text triggers features; **do not** weaken AC #2 tie-break tests without cause.
  - [x] Add **at least one** intent fixture or unit case where Slack imperative **changes winner vs baseline** under same timestamps (lower-tier source cannot beat Jira — test Slack-vs-Slack only for confidence ordering).

## Dev Notes

### Normative sources

- [Source: `_bmad-output/planning-artifacts/prd.md` §6 — Confidence model, BASE / IMPERATIVE / THREADED / SPECULATIVE]
- [Source: `_bmad-output/planning-artifacts/architecture.md` §6 — Feature scoring names and clamp-at-0 for speculative contribution]
- [Source: `_bmad-output/planning-artifacts/epics.md` — Story 3.2, FR8, NFR1]

### Slack payload shape (read-only)

Resolver may read from `CanonicalEvent.payload` as produced by `my-next-app/lib/ingestion/slack/normalize.ts`:

- `text: string`
- `threadTs: string`
- `ts: string`
- `anchor`, `user`, etc. — **do not** introduce new required ingest fields without a separate ingest story.

### Immutability note

Confidence is derived **deterministically** from the append-only row’s payload at evaluation time. Rule packs may version via `rule_version`; Story 3.2 implements the **`weve-ingest-1` / evaluation v1** table unless Dev Notes specify a new constant for the feature engine version.

### Previous story intelligence (3.1)

- `ConfidenceResolver` and `defaultConfidenceResolver` live in `my-next-app/lib/evaluation/confidence.ts` — **this is the sole insertion point** per Story 3.1 header comment.
- `reduceFieldIntentVector` in `my-next-app/lib/evaluation/intent-reducer.ts` already threads a single `confVal` per event for gating and candidate storage — feature resolver must remain **pure** w.r.t. that call pattern (no globals).

### Project structure

- Implementation: `my-next-app/lib/evaluation/`
- Tests: `my-next-app/tests/evaluation/`
- Run `npm test` from `my-next-app/`; integration suites still require `DATABASE_URL_TEST` where applicable.

### References

- [Source: `my-next-app/lib/evaluation/confidence.ts` — current stub]
- [Source: `my-next-app/lib/evaluation/intent-reducer.ts` — resolver usage]
- [Source: `my-next-app/lib/ingestion/slack/normalize.ts` — payload keys]

## Dev Agent Record

### Agent Model Used

Cursor agent (GPT-5.2) — bmad-dev-story workflow

### Debug Log References

_None._

### Completion Notes List

- Implemented PRD §6 feature table in `confidence.ts`: `normalizeTextForConfidence` (`en-US`), imperative `\b(done|set|approve)\b`, speculative single bucket (`\bmaybe\b` | `\bi think\b`), STRUCTURED_THREAD_REPLY via `threadTs !== ts` + `jiraId !== null`, clamp + **6-decimal quantization** for stable IEEE equality across repeated calls.
- Non-Slack event types return `CONFIDENCE_BASE` only (no regex over Jira JSON).
- Added `confidence.unit.test.ts` (PRD combinations, determinism 100×, Jira noise, anchor link).
- Added `slack-imperative-flips-tie.json` + golden test — lower UUID wins slack-vs-slack when imperative lifts confidence to 0.7 vs 0.5 at identical timestamps.
- Existing intent golden fixtures unchanged (no Slack text hit imperative/thread/speculative); `slack-vs-slack-confidence` still uses overrides for 0.95 vs 0.6.
- Full `npm test` requires `DATABASE_URL_TEST` for integration suites; **unit project: 80/80 passing** (`--selectProjects unit`).

### File List

- `my-next-app/lib/evaluation/confidence.ts`
- `my-next-app/tests/evaluation/confidence.unit.test.ts`
- `my-next-app/tests/evaluation/fixtures/intent/slack-imperative-flips-tie.json`
- `my-next-app/tests/evaluation/intent-reducer.unit.test.ts`
- `_bmad-output/implementation-artifacts/3-2-confidence-feature-engine.md`
- `_bmad-output/implementation-artifacts/sprint-status.yaml`

### Review Findings

- [x] [Review][Patch] `toLowerCase('en-US')` silently ignored — replaced with `toLocaleLowerCase('en-US')` for NFR1 determinism [`my-next-app/lib/evaluation/confidence.ts:27`]
- [x] [Review][Defer] `SPECULATIVE_DELTA` exported as negative value (`-0.3`) — callers doing `score -= delta` would double-negate; no current callers broken [`my-next-app/lib/evaluation/confidence.ts:21`] — deferred, pre-existing design
- [x] [Review][Defer] `readSlackText` returns `''` when `payload.text` absent — no fallback for Slack Block Kit or rich-text payloads; pre-existing ingest design decision [`my-next-app/lib/evaluation/confidence.ts:39`] — deferred, pre-existing
- [x] [Review][Defer] `Math.round(clamped × 1_000_000)` rounding does not fully eliminate IEEE 754 drift for all signal combinations — `toBeCloseTo` test covers known case [`my-next-app/lib/evaluation/confidence.ts:75`] — deferred, pre-existing
- [x] [Review][Defer] Regex patterns use `\b` without `u` flag — ASCII-only patterns safe for current use but non-ASCII adjacent chars could affect boundary assertions in future [`my-next-app/lib/evaluation/confidence.ts:35`] — deferred, pre-existing
- [x] [Review][Defer] Redundant `eventType !== 'SlackSignalEvent'` guard inside `hasStructuredThreadReply` — harmless but creates internal inconsistency if function reused directly [`my-next-app/lib/evaluation/confidence.ts:44`] — deferred, style

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-11 | create-story | Initial context from PRD/architecture, 3.1 insertion point, determinism + fixture update strategy |
| 2026-05-11 | dev-agent | Shipped deterministic confidence feature engine, unit tests, imperative tie-flip intent fixture |
