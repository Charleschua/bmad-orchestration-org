# front-end-spec.md: WEVE "Explanation Layer" Experience (v1.1)

This document defines the frontend system for WEVE MVP. The UI is a **human-centered explanation layer** over a deterministic forensic engine. Users should experience clarity and narrative flow, not system internals.

The guiding principle is:

> “Make complex coordination feel like reading a clean story, not inspecting a log file.”

---

## 1. Core UX Philosophy

### 1.1 “Sugar-Coated Complexity”
The system hides all forensic and event-sourcing complexity by default.

Users should only see:
- What is wrong (Drift)
- Why it happened (Explanation)
- What to do next (Action)

Everything else is progressively disclosed.

---

### 1.2 Three-Layer Information Model

All UI is structured into 3 progressive layers:

1. **Summary Layer (Default View)**
   - Simple human-readable status
   - No technical terms (no “Epoch”, “Signal”, “Vector”)

2. **Explanation Layer (Expanded View)**
   - Why the drift exists
   - Evidence summary
   - Key Slack + Jira mismatch

3. **Forensic Layer (Deep Debug Mode)**
   - Full event timeline
   - Confidence breakdown
   - Raw signal trace

Only Layer 1 is shown by default.

---

## 2. Global Experience: The Drift Inbox (Primary Product Surface)

The Drift Inbox is not a table. It is a **priority-driven work queue**.

### 2.1 Default Card Layout (NOT table view)

Each Drift appears as a **card**:

- Title: “Status mismatch in PROJ-123”
- Summary: “Alice marked task as Done in Slack, but Jira is still In Progress”
- Severity Pill:
  - Low / Medium / High (derived from confidence gap + field importance)
- Suggested Action:
  - “Review update” or “Sync with Jira”

### 2.2 Hidden Metadata (Progressive Disclosure)
Available on expand:
- Field impacted
- Confidence score
- Thread reference
- Timestamp

---

## 3. Drift Detail View (Core Interaction Surface)

When a user clicks a Drift, they enter a **Narrative View**, not a data panel.

### 3.1 Story Format Layout

Section structure:

1. **What Happened**
   - Human-readable summary of mismatch

2. **What Slack Suggested**
   - Clean formatted message excerpt (highlight intent sentence)

3. **What Jira Currently Shows**
   - Current system state

4. **Why WEVE Flagged This**
   - Simple explanation:
     > “Slack update is more recent and strongly indicates a status change.”

---

## 4. Evidence System (Progressive Disclosure)

Evidence is NOT shown as a log by default.

### 4.1 Evidence Reveal Behavior

Collapsed state:
- “View supporting evidence (3 messages)”

Expanded state:
- Slack messages shown as chat bubbles (Not log entries)
- Jira updates shown as timeline items

### 4.2 Evidence Card Design

Each Slack message displays:
- User avatar
- Message text (highlight intent phrase)
- Time
- Subtle badge: “Strong signal” / “Weak signal”

No confidence math is shown by default.

---

## 5. Action System (User Interactions)

Actions are framed as **decisions**, not event emissions.

| Action | User Meaning | Backend Event |
| :--- | :--- | :--- |
| Review | “I will inspect this” | No immediate state change |
| Confirm | “This is correct” | Manual_Verify_Event |
| Ignore | “Not relevant” | Manual_Dismiss_Event |
| Sync to Jira | “Apply this change” | Manual_Reconcile_Event |

Important:
- Users never see event names
- System actions are abstracted into plain language

---

## 6. State Visualization (Lightweight, Not Technical)

Replace state machine jargon with simple lifecycle labels:

| Internal State | UI Label |
| :--- | :--- |
| Observed | Detected |
| Actionable | Needs Attention |
| Pending | Syncing |
| Reconciled | Resolved |
| Archived | Closed |

No technical state names are exposed.

---

## 7. Real-Time Updates

### 7.1 Streaming Model
- SSE or WebSocket updates from backend State Store
- UI updates must feel “live but calm”
- Avoid flickering or constant reordering

### 7.2 UX Rule
> “Never disrupt the user’s reading position.”

Updates should:
- Subtly highlight changed cards
- Never auto-open or auto-scroll

---

## 8. Error & Integrity UX

### 8.1 Forensic Integrity Failure
Instead of exposing “Merkle hash failure”:

UI shows:
> “Data integrity issue detected. This drift may be incomplete.”

Optional expand:
- “Technical details” (collapsed)

---

## 9. Non-Goals (Strict UX Boundaries)

The UI will NOT:
- Expose event logs as primary interface
- Show confidence formulas or scoring rules
- Use technical terms like Epoch, Signal, Vector, Merkle (outside debug mode)
- Require users to understand system architecture

---

## 10. Design Language Direction

The UI should feel like:
- Notion (structured simplicity)
- Linear (clean workflow clarity)
- Slack (familiar communication context)

But NOT like:
- Logs
- Dashboards
- Monitoring tools
- Engineering observability systems

---

## Final Principle

> The system is forensic underneath, but narrative on top.

Users should feel they are reading a **clear operational story**, not inspecting a machine.
