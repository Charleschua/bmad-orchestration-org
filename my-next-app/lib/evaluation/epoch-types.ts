import type { FieldKey } from '@/lib/evaluation/field-key';

/** PRD §13 / architecture §13 — field-scoped epoch lifecycle (evaluation-derived only). */
export type EpochStatus = 'Active' | 'Actionable' | 'Reconciled' | 'Archived';

export type EpochTransitionKind = 'Opened' | 'BecameActionable' | 'Reconciled' | 'Archived';

/** Append-only audit entry; never mutate prior records — push only. */
export type EpochTransition = {
  kind: EpochTransitionKind;
  epochId: string;
  threadId: string;
  field: FieldKey;
  epochIndex: number;
  /** Evaluation-time instant (from triggering canonical row). */
  atMs: number;
};

/** Serializable drift epoch row for UI / query layers (projection, not source of truth). */
export type DriftEpochProjectionRow = {
  epochId: string;
  threadId: string;
  field: FieldKey;
  epochIndex: number;
  status: EpochStatus;
  openedAtMs: number;
  lastTransitionAtMs: number;
  /** PRD §6 — max winning signal confidence for this field while epoch was open. */
  epochConfidence: number;
  intentValue: string | null;
  jiraValue: string | null;
};

export type EpochProjectionResult = {
  transitions: EpochTransition[];
  epochs: DriftEpochProjectionRow[];
};

/**
 * Deterministic epoch identity (architecture §4): `(thread_id, field, epoch_index)` as stable string.
 * `epochIndex` counts prior **closed** epochs for this thread+field at open time (0-based).
 */
export function buildEpochId(threadId: string, field: FieldKey, epochIndex: number): string {
  return `${threadId}::${field}::${epochIndex}`;
}
