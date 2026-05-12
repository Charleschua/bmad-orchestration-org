import type { CanonicalEvent } from '@/lib/db/event-log/types';
import type { DriftEpochProjectionRow, EpochStatus } from '@/lib/evaluation/epoch-types';
import type { FieldKey } from '@/lib/evaluation/field-key';

import type { DriftInboxItemDto, DriftInboxSeverity } from '@/lib/drift/inbox-types';

/** Default rule version for inbox when query param omitted (matches evaluation fixtures). */
export const DEFAULT_INBOX_RULE_VERSION = 'weve-rules-1';

/** Default thread scan limit for inbox projection. */
export const DEFAULT_THREAD_LIMIT = 50;

/**
 * Confidence bands for MVP severity (UX §2.1 — derived from signal strength, not shown numerically).
 *   high   : confidence >= 0.85  (strong signal, multiple corroborating events)
 *   medium : confidence >= 0.65  (moderate signal, some uncertainty)
 *   low    : confidence <  0.65  (weak or early signal)
 */
export function severityFromEpochConfidence(confidence: number): DriftInboxSeverity {
  if (!Number.isFinite(confidence) || confidence < 0) {
    return 'low';
  }
  if (confidence >= 0.85) {
    return 'high';
  }
  if (confidence >= 0.65) {
    return 'medium';
  }
  return 'low';
}

/** UX-DR7 — internal epoch status → user-facing label (default view). */
export function statusToDriftLabel(status: EpochStatus): string {
  switch (status) {
    case 'Active':
      return 'Detected';
    case 'Actionable':
      return 'Needs Attention';
    case 'Reconciled':
      return 'Resolved';
    case 'Archived':
      return 'Closed';
    default:
      return 'Detected';
  }
}

export function fieldToDisplayName(field: FieldKey): string {
  switch (field) {
    case 'status':
      return 'Status';
    case 'assignee':
      return 'Assignee';
    case 'due_date':
      return 'Due date';
    default: {
      // Future FieldKey additions fall here; format to title-case rather than leaking raw identifiers.
      const s = field as string;
      return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
    }
  }
}

/** Plain-language CTA; event names never exposed (UX §5). */
export function suggestedActionForDrift(status: EpochStatus): string {
  if (status === 'Active') {
    return 'Review update';
  }
  if (status === 'Actionable') {
    return 'Sync with Jira';
  }
  return 'Review update';
}

/**
 * Latest non-null Jira issue key on the evaluable thread stream.
 * Returns empty string when no event carries a non-empty jiraId.
 */
export function resolveJiraKeyFromEvents(events: CanonicalEvent[]): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const j = events[i]!.jiraId;
    if (j != null && j.trim().length > 0) {
      return j.trim();
    }
  }
  return '';
}

export function buildDriftInboxItem(row: DriftEpochProjectionRow, jiraKey: string): DriftInboxItemDto {
  const fieldName = fieldToDisplayName(row.field);
  const title = jiraKey.length > 0 ? `${fieldName} drift on ${jiraKey}` : `${fieldName} drift — no linked issue`;
  const intent = row.intentValue?.trim() ?? '';
  const jira = row.jiraValue !== null ? String(row.jiraValue).trim() : '';
  const summary =
    intent.length > 0 && jira.length > 0
      ? `Slack suggests “${intent}” while Jira shows “${jira}”.`
      : intent.length > 0
        ? `Latest intent points to “${intent}”.`
        : jira.length > 0
          ? `Jira currently shows “${jira}”.`
          : 'Coordination may be out of sync for this field.';

  return {
    id: row.epochId,
    jiraKey,
    title,
    summary,
    severity: severityFromEpochConfidence(row.epochConfidence),
    statusLabel: statusToDriftLabel(row.status),
    suggestedAction: suggestedActionForDrift(row.status),
  };
}
