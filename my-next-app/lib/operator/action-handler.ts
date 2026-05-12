import { EventLogRepository } from '@/lib/db/event-log/repository';
import type { CanonicalEvent, EventType, NewEvent } from '@/lib/db/event-log/types';
import { projectDriftEpochs } from '@/lib/evaluation/epoch-projection';
import { FIELD_KEYS, type FieldKey } from '@/lib/evaluation/field-key';
import { filterEvaluableEvents, sortEventsForEvaluation } from '@/lib/evaluation/quarantine-eligibility';
import { UUID_RE } from '@/lib/utils/uuid';

/** API enum — maps to UX Confirm / Ignore / Sync to Jira; never exposes internal EventType strings in JSON. */
export type OperatorApiAction = 'confirm' | 'ignore' | 'sync_to_jira';

export type OperatorActionJsonResponse =
  | {
      status: 200;
      ok: true;
      action: OperatorApiAction;
      duplicate: boolean;
      ingestSeq?: string;
    }
  | { status: 400 | 401 | 409 | 500 | 503; error: string };

const ACTION_TO_EVENT_TYPE: Record<OperatorApiAction, EventType> = {
  confirm: 'ManualVerifyEvent',
  ignore: 'ManualDismissEvent',
  sync_to_jira: 'ManualReconcileEvent',
};

function isOperatorApiAction(v: unknown): v is OperatorApiAction {
  return v === 'confirm' || v === 'ignore' || v === 'sync_to_jira';
}

function isFieldKey(v: unknown): v is FieldKey {
  return typeof v === 'string' && (FIELD_KEYS as readonly string[]).includes(v);
}

type ParsedBody = {
  action: OperatorApiAction;
  signalId: string;
  eventTimestamp: Date;
  threadId: string;
  jiraId: string | null;
  ruleVersion: string;
  schemaVersion: string;
  epochId: string;
  field: FieldKey;
  actor: { id: string; displayName?: string };
};

function parseOperatorActionBody(parsed: unknown): { ok: true; body: ParsedBody } | { ok: false; error: string } {
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, error: 'invalid_body' };
  }
  const o = parsed as Record<string, unknown>;
  if (!isOperatorApiAction(o.action)) {
    return { ok: false, error: 'invalid_action' };
  }
  if (typeof o.signalId !== 'string' || !UUID_RE.test(o.signalId)) {
    return { ok: false, error: 'invalid_signal_id' };
  }
  if (typeof o.threadId !== 'string' || o.threadId.trim().length === 0) {
    return { ok: false, error: 'invalid_thread_id' };
  }
  let jiraId: string | null;
  if (o.jiraId === null || o.jiraId === undefined) {
    jiraId = null;
  } else if (typeof o.jiraId === 'string') {
    if (o.jiraId.length === 0) {
      return { ok: false, error: 'invalid_jira_id' };
    }
    jiraId = o.jiraId;
  } else {
    return { ok: false, error: 'invalid_jira_id' };
  }
  if (o.action === 'sync_to_jira' && jiraId === null) {
    return { ok: false, error: 'jira_id_required_for_sync' };
  }
  if (typeof o.ruleVersion !== 'string' || o.ruleVersion.trim().length === 0) {
    return { ok: false, error: 'invalid_rule_version' };
  }
  if (typeof o.schemaVersion !== 'string' || o.schemaVersion.trim().length === 0) {
    return { ok: false, error: 'invalid_schema_version' };
  }
  if (typeof o.epochId !== 'string' || o.epochId.trim().length === 0) {
    return { ok: false, error: 'invalid_epoch_id' };
  }
  if (!isFieldKey(o.field)) {
    return { ok: false, error: 'invalid_field' };
  }
  if (typeof o.actor !== 'object' || o.actor === null) {
    return { ok: false, error: 'invalid_actor' };
  }
  const ar = o.actor as Record<string, unknown>;
  if (typeof ar.id !== 'string' || ar.id.trim().length === 0) {
    return { ok: false, error: 'invalid_actor_id' };
  }
  let displayName: string | undefined;
  if (ar.displayName !== undefined) {
    if (typeof ar.displayName !== 'string' || ar.displayName.length === 0) {
      return { ok: false, error: 'invalid_actor_display_name' };
    }
    displayName = ar.displayName;
  }
  if (o.eventTimestamp === undefined) {
    return { ok: false, error: 'missing_event_timestamp' };
  }
  if (typeof o.eventTimestamp !== 'string') {
    return { ok: false, error: 'invalid_event_timestamp' };
  }
  const d = new Date(o.eventTimestamp);
  if (Number.isNaN(d.getTime())) {
    return { ok: false, error: 'invalid_event_timestamp' };
  }

  return {
    ok: true,
    body: {
      action: o.action,
      signalId: o.signalId,
      eventTimestamp: d,
      threadId: o.threadId.trim(),
      jiraId,
      ruleVersion: o.ruleVersion.trim(),
      schemaVersion: o.schemaVersion.trim(),
      epochId: o.epochId.trim(),
      field: o.field,
      actor: displayName !== undefined ? { id: ar.id, displayName } : { id: ar.id },
    },
  };
}

function validateOpenEpochForOperatorAction(
  b: ParsedBody,
  existingEvents: CanonicalEvent[],
): { ok: true } | { ok: false; error: string } {
  const ordered = sortEventsForEvaluation(existingEvents);
  const evaluable = filterEvaluableEvents(ordered);
  const { epochs } = projectDriftEpochs({ events: evaluable, ruleVersion: b.ruleVersion });
  const row = epochs.find(
    (e) => e.epochId === b.epochId && e.field === b.field && e.threadId === b.threadId,
  );
  if (row === undefined) {
    return { ok: false, error: 'epoch_not_found' };
  }
  if (row.status === 'Reconciled' || row.status === 'Archived') {
    return { ok: false, error: 'epoch_closed' };
  }
  // Confirm maps to ManualVerifyEvent / verify-like behaviour — only meaningful from Active (Story 4.2).
  if (b.action === 'confirm' && row.status !== 'Active') {
    return { ok: false, error: 'epoch_invalid_state' };
  }
  return { ok: true };
}

/**
 * Operator command path: shared secret + JSON body. Mirrors `ingestAnchorLinkFromHttp` auth gating.
 *
 * Response JSON uses `action: confirm | ignore | sync_to_jira` only — never internal EventType names.
 *
 * Idempotent `signalId`: duplicate deliveries return **200** with `duplicate: true` and the existing
 * `ingestSeq` after **readBySignalId** (no epoch re-validation on duplicates).
 *
 * First-time appends run **epoch pre-validation** (Story 4.2): `readByThread` → evaluable stream →
 * `projectDriftEpochs` — failures return **409** with `epoch_not_found`, `epoch_closed`, or
 * `epoch_invalid_state` (confirm requires **Active** open epoch).
 */
export async function processOperatorActionFromHttp(args: {
  rawBody: string;
  headers: Headers;
}): Promise<OperatorActionJsonResponse> {
  const secret = process.env.OPERATOR_API_SECRET;
  if (!secret || !secret.trim()) {
    return { status: 503, error: 'operator_secret_not_configured' };
  }
  if (args.headers.get('x-weve-operator-secret') !== secret) {
    return { status: 401, error: 'operator_secret_invalid' };
  }

  if (args.rawBody.length === 0) {
    return { status: 400, error: 'empty_body' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(args.rawBody);
  } catch {
    return { status: 400, error: 'invalid_json' };
  }

  const parsedBody = parseOperatorActionBody(parsed);
  if (!parsedBody.ok) {
    return { status: 400, error: parsedBody.error };
  }
  const b = parsedBody.body;

  const repo = new EventLogRepository();

  try {
    const existingSignal = await repo.readBySignalId(b.signalId.toLowerCase());
    if (existingSignal !== null) {
      return {
        status: 200,
        ok: true,
        action: b.action,
        duplicate: true,
        ingestSeq: existingSignal.ingestSeq.toString(),
      };
    }

    const threadEvents = await repo.readByThread(b.threadId);
    const epochCheck = validateOpenEpochForOperatorAction(b, threadEvents);
    if (!epochCheck.ok) {
      return { status: 409, error: epochCheck.error };
    }

    const eventType = ACTION_TO_EVENT_TYPE[b.action];
    const payload: Record<string, unknown> = {
      epochId: b.epochId,
      field: b.field,
      actor: b.actor,
    };

    const newEvent: NewEvent = {
      signalId: b.signalId,
      eventTimestamp: b.eventTimestamp,
      threadId: b.threadId,
      jiraId: b.jiraId,
      eventType,
      payload,
      ruleVersion: b.ruleVersion,
      schemaVersion: b.schemaVersion,
    };

    const row = await repo.append(newEvent);
    return {
      status: 200,
      ok: true,
      action: b.action,
      duplicate: row === null,
      ingestSeq: row === null ? undefined : row.ingestSeq.toString(),
    };
  } catch (e) {
    console.error('[operator/action] unhandled error', e);
    return { status: 500, error: 'internal_error' };
  }
}

export function jsonResponseForOperatorAction(result: OperatorActionJsonResponse): Response {
  if (result.status !== 200) {
    return Response.json({ error: result.error }, { status: result.status });
  }
  return Response.json(
    {
      ok: result.ok,
      action: result.action,
      duplicate: result.duplicate,
      ...(result.ingestSeq !== undefined ? { ingestSeq: result.ingestSeq } : {}),
    },
    { status: 200 },
  );
}
