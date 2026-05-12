# Architecture.md: WEVE MVP System Design (v3.4 - Consolidated Production Baseline)

This document defines the physical and logical architecture of WEVE, a deterministic event-sourced reconciliation engine for Slack-to-Jira coordination. The system is designed as a strictly append-only forensic computation pipeline where all derived state is reproducible from the Event Log.

---

## 1. System Architecture Overview

WEVE is built on a strict Event Sourcing architecture where the Event Log is the only source of truth. All other components are projections or deterministic transformations of this log.

Core principles:
- Event Log is immutable and append-only
- All state is derived, never stored as primary truth
- Evaluation is deterministic and replayable
- No external system state is referenced during replay

System layers:
- Ingestion Layer: Normalizes external webhook events into canonical signals
- Event Log: Append-only forensic record of all system inputs and derived events
- Evaluation Layer: Deterministic reducer that computes field-level intent vectors and drift states
- State Store: Materialized projection for UI and query efficiency
- Replay Engine: Identical logic to Evaluation Layer, operating purely on stored events

---

## 2. Event Log (Canonical Truth Layer)

The Event Log is a partitioned, append-only system implemented in PostgreSQL.

Each event represents one immutable fact in time.

Schema (logical):
- signal_id (UUID, global unique)
- event_timestamp (source-of-truth time, not ingestion time)
- thread_id (partition key, required for deterministic evaluation isolation)
- jira_id (nullable anchor reference)
- event_type (SlackSignal | JiraEvent | SystemEvent | OverrideEvent | QuarantineEvent)
- payload (JSONB, raw + enriched metadata)
- rule_version (versioned deterministic logic identifier)
- schema_version (forward compatibility tracking)
- merkle_hash (hash chaining per partition for integrity verification)

Critical constraints:
- Append-only (no updates, no deletes)
- Idempotency enforced via signal_id
- Ordering is NEVER ingestion-based, only evaluation-based

---

## 3. Deterministic Evaluation Model

Evaluation is a pure function:

Field_Intent_Vector = f(Event_Log[thread_id], rule_version)

Rules:
- Evaluation is partitioned strictly by thread_id
- Each field (status, assignee, due_date) is evaluated independently
- No cross-field coupling allowed in computation layer
- No cross-thread computation in core engine

Ordering model:
- Primary: event_timestamp
- Secondary: signal_id (lexicographic tie-breaker)

Critical correction (architectural refinement):
- Ingestion order is irrelevant
- Evaluation order is fully recomputed during both live and replay execution

---

## 4. Drift Model (Corrected Architecture)

A Drift is NOT a single object. It is a field-scoped state derived from evaluation.

Correct structure:

Drift Thread:
- Key: (jira_id + drift_type)
- Represents long-lived coordination context

Drift Epoch:
- Key: (thread_id + epoch_index + field)
- Represents a single lifecycle instance of a field-level mismatch

Critical constraint:
- Epochs are field-specific, not object-wide
- Multiple fields may have independent epochs simultaneously

Epoch lifecycle:
- Created when:
  - Field_Intent_Vector[f] ≥ 0.5 confidence
  - Field_Intent_Vector[f] != Jira_Snapshot[f]
  - No active epoch exists for (thread_id, field)

---

## 5. Intent Vector Computation (Deterministic Reducer)

Intent computation is a stateless reduction function:

Field_Intent_Vector[f] = Reduce(Signals[f])

Rules:
- Field-level independence enforced strictly
- Latest valid signal wins within thread scope
- Speculative signals (< 0.5 confidence) excluded from computation (but stored)

Conflict resolution:
1. Explicit Jira anchor overrides implicit context
2. Higher event_timestamp wins
3. signal_id lexicographic tie-breaker

Critical refinement:
- Intent is NOT a message-level object
- Intent is a field-level aggregated projection

---

## 6. Confidence System (Fully Deterministic Feature Engine)

Confidence is computed via static rule table only.

Allowed mechanism:
- Regex-based feature detection
- Metadata-based flags
- No probabilistic or LLM inference

Feature scoring:
- BASE: 0.5
- IMPERATIVE_KEYWORDS: +0.2
- STRUCTURED_THREAD_REPLY: +0.2
- SPECULATIVE_LANGUAGE: -0.3 (clamped at 0)

Constraints:
- Signal confidence is immutable after ingestion
- Epoch confidence is derived dynamically from signal set
- No retroactive modification allowed

---

## 7. Quarantine System (Formal Partition, Not Side Store)

Quarantine is a logical partition of the Event Log.

Rules:
- Signals without Jira anchor are placed in Quarantine partition
- Quarantine does NOT participate in evaluation until linked
- Rehydration occurs via explicit Signal_Anchor_Link_Event

Critical correction:
- Quarantine is not a separate system
- It is a filtered evaluation state of the same Event Log

---

## 8. Replay Engine (Forensic Parity System)

Replay is identical to live evaluation except:

Differences:
- No watermark applied
- No external API calls
- No live system dependencies

Guarantee:
- Replay(Event_Log, rule_version) == Live_Evaluation_Output

Replay constraints:
- Must reconstruct Epochs deterministically
- Must re-emit identical state transitions
- Must ignore ingestion timing entirely

---

## 9. Concurrency & Distribution Model

Partitioning strategy:
- Partition by thread_id
- Single-writer per partition enforced via:
  - Kafka consumer group partition ownership OR
  - PostgreSQL advisory locks

Guarantees:
- No concurrent mutation within a thread
- Deterministic sequential evaluation per thread

Critical refinement:
- Parallelism is allowed only across threads, never within a thread

---

## 10. Integrity Model (Merkle + Auditability)

Each partition maintains:
- Hash-chained Merkle structure over event sequence

Verification:
- Periodic recomputation of full chain
- Comparison against stored root hash

Guarantee:
- Any tampering or divergence is detectable

---

## 11. State Store (Derived Projection Layer)

State Store contains:
- Active Epochs per thread_id + field
- Materialized intent vectors
- UI-ready reconciliation states

Constraints:
- Fully derived from Event Log
- Can be deleted and rebuilt at any time
- Never treated as source of truth

---

## 12. Failure Model

Ingestion failures:
- Sent to DLQ partition
- Reintroduced only via DLQRecovery event

System failure assumptions:
- Webhooks are unreliable
- Ordering is non-guaranteed
- Duplicate events are expected

System is designed for:
- At-least-once ingestion
- Exactly-once logical processing via idempotency layer

---

## 13. State Machine (Field-Level)

State transitions occur per field epoch:

- Observed → Intent detected
- Observed → Actionable (confidence ≥ 0.8 OR override event)
- Actionable → Reconciled (Jira field matches intent vector)
- Any → Archived (14 days inactivity or Jira deletion)

Critical correction:
- State machine is field-scoped, not object-scoped

---

## 14. System Guarantees

The system guarantees:
- Deterministic replay
- Field-level independence
- Append-only immutability
- Cross-run parity (live == replay)
- Full forensic reconstruction at any timestamp T

Non-goals:
- Predictive modeling
- Semantic understanding beyond rule system
- LLM-based inference in evaluation path

---

## 15. Final System Law

The WEVE system is defined by one invariant:

All observed state is a deterministic projection of an immutable event sequence, evaluated under a versioned rule function, partitioned by thread_id, and reducible to field-level independent intent vectors with full replay equivalence.
