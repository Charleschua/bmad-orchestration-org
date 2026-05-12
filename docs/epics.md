---
stepsCompleted:
  - step-01-validate-prerequisites
  - step-02-design-epics
  - step-03-create-stories
  - step-04-final-validation
inputDocuments:
  - _bmad-output/planning-artifacts/prd.md
  - _bmad-output/planning-artifacts/architecture.md
  - _bmad-output/planning-artifacts/ux-design-front-end-spec.md
---

# bmad-orchestration-org - Epic Breakdown

## Overview

This document decomposes WEVE MVP requirements (PRD v3.3), production architecture (v3.4), and the Explanation Layer UX spec (v1.1) into implementable epics and stories. Epic 1 captures the completed BMad delivery-foundation work; Epics 2–5 deliver the WEVE product in vertical slices that preserve determinism, replay parity, and narrative-first UX.

## Requirements Inventory

### Functional Requirements

FR1: Maintain a single append-only Event Log as the system source of truth; no hidden state outside the log.  
FR2: Support canonical event types including Slack signals, Jira events, and system events (anchor link, override, rehydration, DLQ recovery) with stable payloads and versioning fields.  
FR3: Enforce idempotent ingestion keyed by signal_id globally; duplicates must not corrupt state.  
FR4: Partition the log logically by thread_id for evaluation isolation and single-writer semantics per partition.  
FR5: Route unanchored signals into a Quarantine partition; exclude them from evaluation until an explicit anchor-link event attaches jira_id.  
FR6: Apply field-level deterministic intent reduction (status, assignee, due_date) independently per field.  
FR7: Resolve intent conflicts using strict ordering: explicit Jira anchor over implicit context, higher confidence, latest event_timestamp, signal_id lexicographic tie-break.  
FR8: Compute signal confidence with the fixed rule table (BASE, imperative, threaded reply, speculative) with no NLP or probabilistic inference.  
FR9: Create a Drift Epoch only when frontier conditions hold: intent confidence ≥ threshold, mismatch vs Jira snapshot, no open epoch for (thread_id, field), anchor resolved — epochs are evaluation outputs, not UI inputs.  
FR10: Model drift threads vs field-scoped epochs per PRD; multiple fields may have concurrent epochs for the same thread.  
FR11: Materialize derived state (active epochs, intent vectors, UI-ready reconciliation state) in a disposable projection layer; projection must always be rebuildable from the log.  
FR12: Run Live Evaluation with an optional ingestion watermark for delay tolerance without affecting deterministic ordering rules.  
FR13: Run Replay Engine over the full log with no watermark and no external calls; outputs must match Live for identical inputs and rule_version.  
FR14: Emit human actions only as immutable override-class events (verify, dismiss, reconcile); overrides influence state only through evaluation.  
FR15: Reconcile epochs when Jira snapshot fields equal field intent vectors; reconciliation is always log-derived.  
FR16: Enforce archiving / closure transitions per lifecycle rules (inactivity, deletion, dismissal) without mutating historical events.  
FR17: Send malformed ingestion to DLQ and re-enter only via repair + explicit recovery events.  
FR18: Support integrity tooling (partition hash chain / Merkle-style verification hooks) aligned with architecture for tamper detection.  
FR19: Expose operator-facing workflows: review drift narratives, supporting evidence on demand, and plain-language actions (Review, Confirm, Ignore, Sync to Jira).  
FR20: Map internal lifecycle states to user-facing labels without exposing Epoch/Signal/Merkle jargon in default UI.  
FR21: Deliver calm real-time UI updates (SSE or WebSocket) that do not steal focus or reorder lists disruptively.

### NonFunctional Requirements

NFR1: Deterministic computation — given the same ordered applicable events + rule_version, Evaluation and Replay produce bit-for-bit identical derived outputs.  
NFR2: Forensic fidelity — parity tests shall demonstrate Live_State(T) == Replay_State(T) for representative fixtures.  
NFR3: Scalability — design for at-least-once ingestion with exactly-once logical processing via idempotency.  
NFR4: Concurrency — at most one active writer evaluates a given thread partition at a time (advisory lock or streaming partition ownership acceptable for MVP path).  
NFR5: Security — webhook authenticity validation, least-privilege service credentials for Slack/Jira, secrets not committed.  
NFR6: Observability — structured logs around ingestion/evaluation failures without breaking determinism guarantees.  
NFR7: Accessibility — actionable controls and disclosures meet WCAG-oriented targets for MVP (keyboard paths, semantics for dynamic updates).  
NFR8: Performance — inbox and projection reads meet interactive expectations for MVP scale (explicit targets validated in Story ACs).

### Additional Requirements

- PostgreSQL hosts the canonical append-only event store with JSONB payloads, schema_version, rule_version, and hash-chaining fields per architecture.  
- Evaluation order uses event_timestamp then signal_id; ingestion order is never authoritative.  
- Quarantine is a logical partition of the same store, not a separate database.  
- State store is rebuildable; never treated as primary truth.  
- Single-writer per thread_id using PostgreSQL advisory locks or equivalent until Kafka-style partitioning is introduced.  
- Replay shares the same reducer code path as live evaluation; feature flags must not fork logic silently.  
- Merkle / integrity verification must be computable offline for audit without calling Slack/Jira.

### UX Design Requirements

UX-DR1: Primary surface is a priority-driven Drift Inbox using **cards**, not a dense data table.  
UX-DR2: Each card shows human title, summary, severity pill, and suggested action using plain language (no internal event names).  
UX-DR3: Drift detail uses a **narrative view** with sections: What Happened, What Slack Suggested, What Jira Shows, Why WEVE Flagged This.  
UX-DR4: Evidence is collapsed by default (“View supporting evidence (N messages)”) and expands to chat-style bubbles and Jira timeline items — not raw logs.  
UX-DR5: Slack evidence highlights the intent-bearing phrase; badge strength as “Strong signal” / “Weak signal” without exposing formulas.  
UX-DR6: Actions appear as decisions: Review, Confirm, Ignore, Sync to Jira — mapped to backend semantics without surfacing event type strings.  
UX-DR7: Map internal states to labels: Observed→Detected, Actionable→Needs Attention, Pending→Syncing, Reconciled→Resolved, Archived→Closed.  
UX-DR8: Real-time updates use SSE or WebSocket; changed cards subtly highlight without auto-scroll or forced focus changes.  
UX-DR9: Integrity failures show empathetic copy (“Data integrity issue detected…”) with optional collapsed technical details — never default Merkle jargon.  
UX-DR10: Visual direction aligns with structured simplicity (Notion/Linear-like) with Slack-familiar message context.

### FR Coverage Map

FR1–FR5: Epic 2 — Immutable coordination record  
FR6–FR11: Epic 3 — Forensic evaluation core  
FR12–FR18: Epic 3 (primary) with integrity hooks feeding Epic 5 messaging  
FR14–FR16: Epic 4 — Trusted human actions  
FR19–FR21: Epic 5 — Drift explanation experience  
NFR1–NFR8: Span Epics 2–5; explicit hardening in Epic 3–5 stories  
UX-DR1–UX-DR10: Epic 5 — Drift explanation experience (with API contracts from Epics 3–4)

## Epic List

### Epic 1: Delivery foundation

Complete BMad artifact alignment so implementation agents can run without missing-input halts.

**FRs covered:** (process) — supports all downstream delivery.

### Epic 2: Immutable coordination record

Enable the system to ingest Slack and Jira activity into a canonical, append-only event log with quarantine for unanchored signals and guarded failure handling — operators gain a trustworthy forensic ledger.

**FRs covered:** FR1–FR5, portions of FR17–FR18 (ingestion/DLQ/integrity hooks)

### Epic 3: Forensic evaluation core

Deliver deterministic field-level intent, confidence, epoch lifecycle, and replay-identical outputs — coordinators get technically correct drift signals before narrative UX.

**FRs covered:** FR6–FR13, FR10, FR17–FR18 (evaluation-facing)

### Epic 4: Trusted human actions

Let operators verify, dismiss, or reconcile mismatches via plain-language commands that emit the correct immutable override events evaluated like any other signal.

**FRs covered:** FR14–FR16

### Epic 5: Drift explanation experience

Ship the Explanation Layer UX: inbox cards, narrative detail, progressive evidence, calming realtime updates, and integrity-aware messaging atop the deterministic core.

**FRs covered:** FR19–FR21 + UX-DR1–UX-DR10

---

## Epic 1: Delivery foundation

Maintain BMad Method planning and sprint artifacts so downstream WEVE implementation can iterate predictably.

### Story 1.1: Sprint tracking bootstrap

As a developer,
I want sprint tracking files aligned with BMad Method,
So that I can run create-story and dev-story without manual HALTs.

**Acceptance Criteria:**

**Given** BMad implementation paths exist  
**When** I follow the story workflow  
**Then** sprint-status.yaml and story files stay in sync under `_bmad-output/implementation-artifacts`

---

## Epic 2: Immutable coordination record

Deliver the append-only Postgres event backbone, ingestion normalization from Slack/Jira webhooks, quarantine + anchor-link flow, idempotency, DLQ, and partition-level integrity scaffolding.

### Story 2.1: Canonical event schema and PostgreSQL append-only log

As a platform engineer,
I want canonical event rows persisted append-only per architecture,
So that evaluation and replay always share identical inputs.

**Implements:** FR1, FR2, NFR5, PostgreSQL bullets.

**Acceptance Criteria:**

**Given** an empty database with migration tooling available  
**When** migrations apply  
**Then** a table exists for immutable events including signal_id, event_timestamp, thread_id, nullable jira_id, event_type, JSONB payload, rule_version, schema_version, partition key fields, and monotonic ingest metadata  
**And** constraints forbid UPDATE/DELETE in application layer via repository API (enforce append-only semantics)  
**And** uniqueness on signal_id prevents duplicate commits

**Given** sample fixture events  
**When** inserted twice with the same signal_id  
**Then** the second insert is rejected or no-ops deterministically without partial state corruption

---

### Story 2.2: Slack and Jira webhook ingestion and normalization

As an integration engineer,
I want webhook payloads normalized into canonical events,
So that downstream evaluation never couples to vendor JSON shapes.

**Implements:** FR2, FR4, NFR3, FR17 (ingress path).

**Acceptance Criteria:**

**Given** raw Slack webhook JSON fixtures representative of threaded messages linked to tickets  
**When** ingestion runs  
**Then** SlackSignalEvent records are emitted with thread_id, timestamps, payload capture, and anchor metadata when present

**Given** raw Jira webhook fixtures for issue updates  
**When** ingestion runs  
**Then** JiraEvent records capture issue key, field snapshots needed for evaluation, and timestamps aligned to architecture ordering rules

**Given** malformed payloads  
**When** ingestion validates  
**Then** events are rejected into DLQ with structured error codes without throwing away prior good events

---

### Story 2.3: Quarantine partition and anchor link flow

As a reconciliation operator,
I want unanchored Slack signals quarantined until linked,
So that evaluation never runs on incomplete context.

**Implements:** FR5, Quarantine architecture rules.

**Acceptance Criteria:**

**Given** a Slack signal lacking jira_id  
**When** ingested  
**Then** it is stored in the quarantine partition flag and excluded from evaluation queries

**Given** a later Signal_Anchor_Link_Event (or architecture-equivalent) referencing signal_id + jira_id  
**When** processed idempotently  
**Then** the signal becomes eligible for evaluation without mutating prior rows (append new events only)

**Given** replay of the same log  
**When** quarantine + link events are replayed  
**Then** eligibility timing matches live ingestion outcomes

---

### Story 2.4: Idempotency DLQ and partition integrity hooks

As a reliability engineer,
I want duplicate and poison messages handled with integrity hooks,
So that operators can trust the ledger under failures.

**Implements:** FR3, FR17, FR18 (hook), NFR3, NFR6.

**Acceptance Criteria:**

**Given** duplicate deliveries of the same webhook  
**When** ingestion runs  
**Then** only one canonical event is recorded and duplicates are acknowledged safely

**Given** poison messages  
**When** DLQ handler runs  
**Then** events are recorded in DLQ metadata and re-entry requires an explicit recovery event after repair

**Given** a partition of events for a thread_id  
**When** integrity job runs  
**Then** a chained hash root can be computed and compared to stored values to detect tampering

---

## Epic 3: Forensic evaluation core

Implement deterministic field-level intent, confidence scoring, epoch lifecycle, projection updates, and replay parity shared with live evaluation.

### Story 3.1: Deterministic field-level intent reducer

As a reconciliation engineer,
I want intent vectors derived purely from ordered events,
So that each field’s truth is explainable and stable.

**Implements:** FR6, FR7, FR10, architecture ordering.

**Acceptance Criteria:**

**Given** ordered signals for a thread and field within a rule_version  
**When** reduction runs  
**Then** Field_Intent_Vector entries follow explicit anchor, confidence, timestamp, signal_id precedence

**Given** conflicting signals for the same field  
**When** reduction runs  
**Then** results match golden vector fixtures without referring to ingestion order

**Given** cross-field signals  
**When** evaluated  
**Then** fields remain independent (no cross-field coupling in code path)

---

### Story 3.2: Confidence feature engine

As a rules engineer,
I want confidence computed only via regex and metadata flags,
So that determinism is preserved.

**Implements:** FR8, NFR1.

**Acceptance Criteria:**

**Given** messages with imperative, threaded, and speculative patterns per PRD  
**When** features run  
**Then** scores match published tables including clamping rules

**Given** the same message text and metadata  
**When** evaluated on different machines  
**Then** outputs are identical

---

### Story 3.3: Drift epoch lifecycle and state projection

As an operator-facing service,
I want epochs created and transitioned only via evaluation rules,
So that UI can query materialized drift state safely.

**Implements:** FR9, FR11, FR15, FR16 (evaluation side), FR10.

**Acceptance Criteria:**

**Given** intent vs Jira snapshot mismatch with confidence ≥ thresholds and no conflicting open epoch  
**When** evaluation runs  
**Then** an epoch is opened with deterministic identifiers derived from architecture keys

**Given** reconciliation conditions met  
**When** evaluation runs  
**Then** epochs transition to Reconciled without rewriting historical epoch records (append deltas only)

**Given** archiving rules fire  
**When** evaluation processes inactivity/disposal events  
**Then** epochs move to Archived/Closed equivalents in projection with timestamps driven by configured policy

---

### Story 3.4: Replay engine parity with live evaluation

As an auditor,
I want replay outputs identical to live for the same cutoff,
So that forensic fidelity holds.

**Implements:** FR12, FR13, NFR2, Replay architecture section.

**Acceptance Criteria:**

**Given** a frozen event log fixture and fixed rule_version  
**When** live evaluation streaming mode is simulated versus replay runner  
**Then** epoch sets, intents, and projection snapshots at selected checkpoints are identical (automated parity test harness)

**Given** watermark configuration for live-only delay tolerance  
**When** replay runs  
**Then** watermark is ignored and deterministic ordering unchanged

---

## Epic 4: Trusted human actions

Expose override pathways that mint the correct immutable events and flow through evaluation.

### Story 4.1: Override events API and command handling

As a coordinator,
I want Confirm, Ignore, and Sync decisions honored as system events,
So that human judgment stays on the audit trail.

**Implements:** FR14, FR19 (action side), UX-DR6 mapping.

**Acceptance Criteria:**

**Given** an authenticated operator issues Confirm on an open epoch  
**When** API processes the command  
**Then** a Manual_Verify_Event (name per PRD) is appended with actor context and idempotency key

**Given** Ignore and Sync commands  
**When** processed  
**Then** Manual_Dismiss_Event and Manual_Reconcile_Event append with the same guarantees

**Given** UI label copy  
**When** surfaced to clients  
**Then** users never see raw event type strings in default responses

---

### Story 4.2: Evaluation integration for override transitions

As a platform engineer,
I want overrides to affect only through evaluation,
So that state machine integrity remains auditable.

**Implements:** FR14, FR15, FR16 (override branches), PRD override model.

**Acceptance Criteria:**

**Given** override events interleaved with Slack/Jira history  
**When** evaluation runs  
**Then** transitions to Actionable/Reconciled follow PRD ordering and never short-circuit validation

**Given** illegal override attempts (unknown epoch, closed epoch)  
**When** submitted  
**Then** API returns domain errors without appending events

---

## Epic 5: Drift explanation experience

Deliver the Notion/Linear-inspired UI that narrates drift, exposes evidence progressively, streams updates calmly, and reflects integrity status.

### Story 5.1: Drift inbox and card layout

As a busy coordinator,
I want a card-based drift inbox with severity and actions,
So that I can triage without reading logs.

**Implements:** FR19, UX-DR1, UX-DR2, UX-DR7 (label usage).

**Acceptance Criteria:**

**Given** projection API returns active drifts  
**When** inbox loads  
**Then** each drift renders as a card with title, summary, severity pill, and suggested action consistent with UX spec

**Given** internal state values from API  
**When** rendered  
**Then** only mapped user-facing labels appear in default view (no Epoch/Signal/Merkle terms)

**Given** keyboard users  
**When** navigating cards  
**Then** focus order and activation targets are accessible per UX-DR7/UX-DR10 guidance

---

### Story 5.2: Narrative drift detail and evidence disclosure

As an investigator,
I want the story-form detail view and collapsible evidence,
So that I understand mismatches without forensic training.

**Implements:** FR19, UX-DR3, UX-DR4, UX-DR5.

**Acceptance Criteria:**

**Given** a selected drift  
**When** detail opens  
**Then** sections follow What Happened / Slack / Jira / Why WEVE Flagged ordering

**Given** evidence collapsed  
**When** user expands  
**Then** chat-style rendering shows highlighted intent phrases and strength badges without numeric confidence by default

**Given** forensic mode flag (internal or power user)  
**When** enabled  
**Then** additional technical fields become available without polluting default layout

---

### Story 5.3: Calm realtime updates and integrity messaging

As a coordinator,
I want live updates that respect my reading position and honest integrity status,
So that I trust the UI during incidents.

**Implements:** FR20, FR21, UX-DR8, UX-DR9, NFR7.

**Acceptance Criteria:**

**Given** SSE or WebSocket connection to State Store projection changes  
**When** updates arrive  
**Then** UI applies subtle highlight animations without auto-scroll or focus theft

**Given** integrity check failures from backend  
**When** surfaced  
**Then** copy matches empathetic pattern with optional collapsed technical details per UX-DR9

**Given** dynamic updates  
**When** announced to assistive tech  
**Then** polite live regions follow WCAG-oriented patterns validated in Story test notes

---

## Validation summary (Step 4)

- **FR coverage:** FR1–FR21 each map to at least one story AC cluster; cross-cutting NFRs cited where enforced.  
- **UX coverage:** UX-DR1–UX-DR10 assigned to Epic 5 with explicit ACs.  
- **Story dependencies:** Within each epic, stories only rely on prior numbered stories; Epics 2→3→4→5 stack in delivery order without forward references inside an epic.  
- **Technology alignment:** Append-only Postgres log, reducer ordering, replay parity, override events, and UX narrative model match PRD/Architecture/UX documents.  
- **Database principle:** Tables and modules appear when the story introducing them requires persistence or logic — no “create all tables” story.

When you regenerate `sprint-status.yaml` from this file, run **`bmad-sprint-planning`** (or equivalent) and keep **never downgrade** preservation for already **done** items.
