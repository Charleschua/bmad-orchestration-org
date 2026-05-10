# WEVE MVP PRD v3.3: Final Consolidated Deterministic Computation Contract

## 1. Product Identity & Determinism Guarantee
WEVE is a forensic reconciliation engine that detects mismatches between Slack coordination intent and Jira operational state.

Core Principle:  
The system state at any time T is a pure, deterministic function of an immutable Event Log.

Hard constraints:
- No hidden state outside the Event Log
- No non-deterministic computation in Evaluation or Replay
- Live and Replay MUST produce identical outputs given identical logs + rule_version
- No dependency on ingestion order, webhook timing, or runtime system state

---

## 2. Event Log (Single Source of Truth)
The Event Log is an append-only immutable sequence of events.

Event types include:
- SlackSignalEvent
- JiraEvent
- SystemGeneratedEvent (AnchorLink, Override, Rehydration, DLQRecovery)

Each event contains:
- signal_id
- event_timestamp
- thread_id
- jira_id (optional)
- event_type
- payload
- rule_version

---

## 3. Drift Thread & Drift Epoch Model
A Drift Thread is a logical grouping defined by:
(thread_id + jira_id + drift_type)

A Drift Epoch is the execution unit defined by:
(epoch_id = thread_id + field + epoch_index)

Key correction:
- Threads group history
- Epochs represent active evaluation windows per field
- Epochs are NOT created by UI or ingestion, but only by deterministic evaluation

---

## 4. Epoch Frontier (Creation Logic)
An Epoch is created only when ALL conditions are met:
- Field_Intent_Vector[field].confidence ≥ 0.5
- Field_Intent_Vector[field] ≠ Jira_Snapshot[field]
- No existing open Epoch for (thread_id, field)
- Jira anchor is resolved

---

## 5. Intent System (Field-Level Deterministic Reduction)
Each field (status, assignee, due_date) is evaluated independently.

Intent is computed as:
Field_Intent_Vector = f(signals, rule_version, thread_id, field)

Resolution rules (strict order):
- Explicit Jira anchor overrides implicit context
- Higher confidence wins
- Latest timestamp wins
- signal_id lexicographic tie-breaker

Within an Epoch:
- Latest valid signal replaces previous value (monotonic within field only)

---

## 6. Confidence Model (Fully Deterministic Ruleset)
Signal confidence is computed via fixed rules:

BASE = 0.5  
IMPERATIVE (+0.2): regex match (done, set, approve)  
THREADED (+0.2): reply to Jira-linked bot  
SPECULATIVE (-0.3): maybe, I think  

Constraints:
- No NLP or embeddings
- Fully rule-based
- Immutable after ingestion

Epoch confidence:
Epoch_Confidence = max(signal_confidence within epoch)

---

## 7. Quarantine System
Quarantine is a partition of the Event Log for unanchored signals.

Rules:
- Signals without Jira anchor go to quarantine
- No evaluation occurs until AnchorLinkEvent is emitted
- Rehydrated signals are treated as new events at link time
- No retroactive modification of past Epochs

---

## 8. Evaluation vs Replay Contract
Live Evaluation:
- Uses watermark (T - 5 min) only for ingestion delay tolerance
- May buffer events briefly

Replay Engine:
- Ignores watermark completely
- Uses full Event Log only
- Cannot call external systems

Parity requirement:
Live_State(T) == Replay_State(T)

---

## 9. Reconciliation Logic
An Epoch is Reconciled when:
Jira[field] == Field_Intent_Vector[field]

Important constraints:
- Manual actions do not directly mutate state
- They emit Override Events that participate in evaluation
- Reconciliation is always log-derived, never action-derived

---

## 10. Override Model (Human Actions as Events)
Human actions are immutable events:
- Manual_Verify_Event
- Manual_Dismiss_Event
- Manual_Reconcile_Event

Rules:
- Overrides do not modify confidence
- Overrides influence state transitions only through evaluation logic

---

## 11. Concurrency Model
Single-writer enforcement:
- Partition key = thread_id
- Only one worker evaluates a thread at a time

Purpose:
- Prevent race conditions
- Guarantee deterministic ordering
- Ensure consistent Epoch transitions

---

## 12. Failure & Integrity Model
DLQ:
- Malformed events go to Dead Letter Queue
- Re-enter system only when repaired and re-emitted

Integrity:
- Event Log validated using Merkle Root comparison across partitions

---

## 13. State Machine
Transitions:
- No Epoch → Active Epoch (Epoch Frontier conditions met)
- Active → Actionable (Epoch_Confidence ≥ 0.8 OR Override Event)
- Actionable → Reconciled (field equality confirmed via Jira snapshot)
- Any → Archived (14 days inactivity OR deletion OR manual dismissal)

---

## 14. Metrics
Actionable Accuracy = verified_actionable / total_actionable  
MTTR = time(epoch_created → reconciled)  
Forensic Fidelity = Live_Replay_Output == Replay_Output  
Ingestion Integrity = accepted_events / total_events  

---

## 15. Non-Goals
WEVE does NOT:
- perform semantic reasoning beyond regex rules
- use LLMs in evaluation or replay
- resolve cross-thread conflicts in backend
- modify historical events
- perform predictive modeling
- collapse multiple threads into a single truth model

---

## 16. System Law
Every state transition must be fully explainable as a deterministic consequence of ordered events in the Event Log, with zero hidden computation paths.
