import type { CanonicalEvent } from '@/lib/db/event-log/types';

import { defaultConfidenceResolver } from '@/lib/evaluation/confidence';
import {
  buildEpochId,
  type DriftEpochProjectionRow,
  type EpochProjectionResult,
  type EpochTransition,
  type EpochTransitionKind,
} from '@/lib/evaluation/epoch-types';
import { FIELD_KEYS, type FieldKey } from '@/lib/evaluation/field-key';
import { reduceFieldIntentVector } from '@/lib/evaluation/intent-reducer';
import { latestJiraFieldSnapshot, latestResolvedJiraId } from '@/lib/evaluation/jira-field-snapshot';
import { sortEventsForEvaluation } from '@/lib/evaluation/quarantine-eligibility';
import { compareStrings } from '@/lib/utils/compare-strings';

/** Default 14-day inactivity archive (PRD §13) — exported for operator pre-append projection parity. */
export const DEFAULT_DRIFT_INACTIVITY_MS = 14 * 24 * 60 * 60 * 1000;

type OpenEpochState = {
  epochIndex: number;
  status: 'Active' | 'Actionable';
  openedAtMs: number;
  lastTransitionAtMs: number;
  epochConfidence: number;
  intentValue: string | null;
  jiraValue: string | null;
  lastFieldActivityMs: number;
  trackedIntent: string;
  trackedJira: string;
};

function kindRank(k: EpochTransitionKind): number {
  switch (k) {
    case 'Opened':
      return 0;
    case 'BecameActionable':
      return 1;
    case 'Reconciled':
      return 2;
    case 'Archived':
      return 3;
    default:
      return 99;
  }
}

/** Story 4.x will narrow payload; `field` omitted → all open epochs on thread (stub). */
export function readOverrideTargetField(payload: Record<string, unknown>): FieldKey | null {
  const f = payload.field;
  if (typeof f === 'string' && (FIELD_KEYS as readonly string[]).includes(f)) {
    return f as FieldKey;
  }
  return null;
}

export function readManualDismissEpochId(payload: Record<string, unknown>): string | null {
  const e = payload.epochId;
  return typeof e === 'string' && e.trim().length > 0 ? e.trim() : null;
}

/** `OverrideEvent` or PRD confirm (`ManualVerifyEvent`) — Active → Actionable for scoped fields. */
function isVerifyLikeEventType(t: CanonicalEvent['eventType']): boolean {
  return t === 'OverrideEvent' || t === 'ManualVerifyEvent';
}

function applyVerifyLikeOverride(params: {
  endEvt: CanonicalEvent;
  threadId: string;
  open: Map<FieldKey, OpenEpochState>;
  rowsById: Map<string, DriftEpochProjectionRow>;
  transitions: EpochTransition[];
}): void {
  const target = readOverrideTargetField(params.endEvt.payload);
  const atMs = params.endEvt.eventTimestamp.getTime();
  for (const f of FIELD_KEYS) {
    if (target !== null && target !== f) {
      continue;
    }
    const st = params.open.get(f);
    if (st !== undefined && st.status === 'Active') {
      st.status = 'Actionable';
      st.lastTransitionAtMs = atMs;
      const eid = buildEpochId(params.threadId, f, st.epochIndex);
      params.transitions.push({
        kind: 'BecameActionable',
        epochId: eid,
        threadId: params.threadId,
        field: f,
        epochIndex: st.epochIndex,
        atMs,
      });
      patchRow(params.rowsById, eid, { status: 'Actionable', lastTransitionAtMs: atMs });
    }
  }
}

function applyManualDismiss(params: {
  endEvt: CanonicalEvent;
  threadId: string;
  open: Map<FieldKey, OpenEpochState>;
  rowsById: Map<string, DriftEpochProjectionRow>;
  transitions: EpochTransition[];
  closeEpoch: (f: FieldKey, st: OpenEpochState, kind: 'Reconciled' | 'Archived', atMs: number) => void;
}): void {
  const field = readOverrideTargetField(params.endEvt.payload);
  const epochIdPayload = readManualDismissEpochId(params.endEvt.payload);
  if (field === null || epochIdPayload === null) {
    return;
  }
  const st = params.open.get(field);
  if (st === undefined) {
    return;
  }
  if (st.status !== 'Active' && st.status !== 'Actionable') {
    return;
  }
  const eid = buildEpochId(params.threadId, field, st.epochIndex);
  if (eid !== epochIdPayload) {
    return;
  }
  const atMs = params.endEvt.eventTimestamp.getTime();
  params.closeEpoch(field, st, 'Archived', atMs);
}

function ensureRow(
  rowsById: Map<string, DriftEpochProjectionRow>,
  row: DriftEpochProjectionRow,
): void {
  rowsById.set(row.epochId, row);
}

function patchRow(
  rowsById: Map<string, DriftEpochProjectionRow>,
  epochId: string,
  patch: Partial<DriftEpochProjectionRow>,
): void {
  const prev = rowsById.get(epochId);
  if (prev === undefined) {
    return;
  }
  rowsById.set(epochId, { ...prev, ...patch });
}

function projectOneThread(
  sorted: CanonicalEvent[],
  ruleVersion: string,
  inactivityMs: number,
): { transitions: EpochTransition[]; rowsById: Map<string, DriftEpochProjectionRow> } {
  const transitions: EpochTransition[] = [];
  const rowsById = new Map<string, DriftEpochProjectionRow>();

  if (sorted.length === 0) {
    return { transitions, rowsById };
  }

  const threadId = sorted[0]!.threadId;
  const nowRef = sorted.reduce((m, e) => Math.max(m, e.eventTimestamp.getTime()), -Infinity);

  const closedCount = new Map<FieldKey, number>();
  const open = new Map<FieldKey, OpenEpochState>();

  const closeEpoch = (
    f: FieldKey,
    st: OpenEpochState,
    kind: 'Reconciled' | 'Archived',
    atMs: number,
  ): void => {
    const eid = buildEpochId(threadId, f, st.epochIndex);
    transitions.push({
      kind,
      epochId: eid,
      threadId,
      field: f,
      epochIndex: st.epochIndex,
      atMs,
    });
    patchRow(rowsById, eid, {
      status: kind,
      lastTransitionAtMs: atMs,
      epochConfidence: st.epochConfidence,
      intentValue: st.intentValue,
      jiraValue: st.jiraValue,
    });
    open.delete(f);
    closedCount.set(f, (closedCount.get(f) ?? 0) + 1);
  };

  const tryInactivity = (): void => {
    for (const f of FIELD_KEYS) {
      const st = open.get(f);
      if (!st) continue;
      if (nowRef - st.lastFieldActivityMs >= inactivityMs) {
        closeEpoch(f, st, 'Archived', nowRef);
      }
    }
  };

  for (let i = 0; i < sorted.length; i += 1) {
    const prefix = sorted.slice(0, i + 1);
    const endEvt = sorted[i]!;

    tryInactivity();

    // Story 4.2: operator / legacy override paths — overrides never emit Reconciled by themselves.
    if (isVerifyLikeEventType(endEvt.eventType)) {
      applyVerifyLikeOverride({ endEvt, threadId, open, rowsById, transitions });
    } else if (endEvt.eventType === 'ManualDismissEvent') {
      applyManualDismiss({
        endEvt,
        threadId,
        open,
        rowsById,
        transitions,
        closeEpoch,
      });
    }
    // ManualReconcileEvent: audit-only in the log — Reconciled still requires intent vs Jira equality below.

    const jiraId = latestResolvedJiraId(prefix);
    const jiraSnap = latestJiraFieldSnapshot(prefix);
    const { vectors } = reduceFieldIntentVector({
      events: prefix,
      ruleVersion,
      confidence: defaultConfidenceResolver,
    });

    for (const f of FIELD_KEYS) {
      const w = vectors[f];
      const jVal = jiraSnap[f];
      const intentNorm = w !== undefined ? w.value.trim() : '';
      const jiraNorm = jVal !== undefined ? String(jVal).trim() : '';

      let st = open.get(f);

      if (st !== undefined) {
        if (w !== undefined) {
          const nextConf = Math.max(st.epochConfidence, w.confidence);
          if (nextConf !== st.epochConfidence || st.intentValue !== w.value) {
            st.epochConfidence = nextConf;
            st.intentValue = w.value;
            patchRow(rowsById, buildEpochId(threadId, f, st.epochIndex), {
              epochConfidence: st.epochConfidence,
              intentValue: st.intentValue,
            });
          }
        }
        st.jiraValue = jVal ?? null;

        if (intentNorm !== st.trackedIntent || jiraNorm !== st.trackedJira) {
          st.lastFieldActivityMs = endEvt.eventTimestamp.getTime();
          st.trackedIntent = intentNorm;
          st.trackedJira = jiraNorm;
        }

        if (st.status === 'Active' && st.epochConfidence >= 0.8) {
          st.status = 'Actionable';
          st.lastTransitionAtMs = endEvt.eventTimestamp.getTime();
          const eid = buildEpochId(threadId, f, st.epochIndex);
          transitions.push({
            kind: 'BecameActionable',
            epochId: eid,
            threadId,
            field: f,
            epochIndex: st.epochIndex,
            atMs: st.lastTransitionAtMs,
          });
          patchRow(rowsById, eid, { status: 'Actionable', lastTransitionAtMs: st.lastTransitionAtMs });
        }

        const reconciled =
          st.status === 'Actionable' &&
          w !== undefined &&
          jVal !== undefined &&
          intentNorm.length > 0 &&
          jiraNorm.length > 0 &&
          intentNorm === jiraNorm;

        if (reconciled) {
          closeEpoch(f, st, 'Reconciled', endEvt.eventTimestamp.getTime());
          st = undefined;
        }
      }

      const stillClosed = open.get(f) === undefined;
      if (stillClosed) {
        const frontier =
          jiraId !== null &&
          w !== undefined &&
          w.confidence >= 0.5 &&
          intentNorm !== jiraNorm;

        if (frontier) {
          const epochIndex = closedCount.get(f) ?? 0;
          const eid = buildEpochId(threadId, f, epochIndex);
          const atMs = endEvt.eventTimestamp.getTime();
          const next: OpenEpochState = {
            epochIndex,
            status: 'Active',
            openedAtMs: atMs,
            lastTransitionAtMs: atMs,
            epochConfidence: w.confidence,
            intentValue: w.value,
            jiraValue: jVal ?? null,
            lastFieldActivityMs: atMs,
            trackedIntent: intentNorm,
            trackedJira: jiraNorm,
          };
          open.set(f, next);
          transitions.push({
            kind: 'Opened',
            epochId: eid,
            threadId,
            field: f,
            epochIndex,
            atMs,
          });
          ensureRow(rowsById, {
            epochId: eid,
            threadId,
            field: f,
            epochIndex,
            status: 'Active',
            openedAtMs: atMs,
            lastTransitionAtMs: atMs,
            epochConfidence: next.epochConfidence,
            intentValue: next.intentValue,
            jiraValue: next.jiraValue,
          });
        }
      }
    }
  }

  for (const f of FIELD_KEYS) {
    const st = open.get(f);
    if (st === undefined) continue;
    if (nowRef - st.lastFieldActivityMs >= inactivityMs) {
      closeEpoch(f, st, 'Archived', nowRef);
    }
  }

  transitions.sort(
    (a, b) =>
      a.atMs - b.atMs ||
      compareStrings(a.epochId, b.epochId) ||
      kindRank(a.kind) - kindRank(b.kind),
  );

  return { transitions, rowsById };
}

/**
 * Pure projection: deterministic drift epochs + append-only transition log from evaluable history.
 * Sorts by evaluation order; partitions by `threadId`. No wall clock, no env.
 */
export function projectDriftEpochs(args: {
  events: CanonicalEvent[];
  ruleVersion: string;
  inactivityMs?: number;
}): EpochProjectionResult {
  const inactivityMs = args.inactivityMs ?? DEFAULT_DRIFT_INACTIVITY_MS;
  const sorted = sortEventsForEvaluation(args.events);
  const byThread = new Map<string, CanonicalEvent[]>();
  for (const e of sorted) {
    const arr = byThread.get(e.threadId);
    if (arr === undefined) {
      byThread.set(e.threadId, [e]);
    } else {
      arr.push(e);
    }
  }

  const allTransitions: EpochTransition[] = [];
  const allRows = new Map<string, DriftEpochProjectionRow>();

  for (const [, threadEvents] of byThread) {
    const { transitions, rowsById } = projectOneThread(threadEvents, args.ruleVersion, inactivityMs);
    allTransitions.push(...transitions);
    for (const [k, v] of rowsById) {
      allRows.set(k, v);
    }
  }

  allTransitions.sort(
    (a, b) =>
      a.atMs - b.atMs ||
      compareStrings(a.epochId, b.epochId) ||
      kindRank(a.kind) - kindRank(b.kind),
  );

  const epochs = [...allRows.values()].sort((a, b) => compareStrings(a.epochId, b.epochId));

  return { transitions: allTransitions, epochs };
}
