import type { CanonicalEvent } from '@/lib/db/event-log/types';
import type { FieldKey } from '@/lib/evaluation/field-key';

/**
 * Snapshots mirrored from ingest (`payload.fields`), aligned with {@link normalizeJiraWebhook}.
 *
 * Serialization for intent:
 * - `status`: `status.name`, else fallback `status.id`
 * - `assignee`: `assignee.accountId`, else `assignee.displayName`
 * - `due_date`: `duedate` ISO date substring (stored as string from Jira)
 */
export function extractJiraFieldContributions(event: CanonicalEvent): Partial<Record<FieldKey, string>> {
  if (event.eventType !== 'JiraEvent') {
    return {};
  }
  const raw = event.payload.fields;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const fields = raw as Record<string, unknown>;
  const out: Partial<Record<FieldKey, string>> = {};

  const statusRaw = fields.status;
  if (typeof statusRaw === 'string' && statusRaw.trim().length > 0) {
    out.status = statusRaw.trim();
  } else if (statusRaw !== null && typeof statusRaw === 'object' && !Array.isArray(statusRaw)) {
    const st = statusRaw as Record<string, unknown>;
    if (typeof st.name === 'string' && st.name.trim().length > 0) {
      out.status = st.name.trim();
    } else if (typeof st.id === 'string' && st.id.trim().length > 0) {
      out.status = st.id.trim();
    }
  }

  const assigneeRaw = fields.assignee;
  if (assigneeRaw === null || assigneeRaw === undefined) {
    // explicit absent assignee produces no contributor (distinct from textual "unassigned" if needed later)
  } else if (typeof assigneeRaw === 'object' && !Array.isArray(assigneeRaw)) {
    const a = assigneeRaw as Record<string, unknown>;
    if (typeof a.accountId === 'string' && a.accountId.trim().length > 0) {
      out.assignee = a.accountId.trim();
    } else if (typeof a.displayName === 'string' && a.displayName.trim().length > 0) {
      out.assignee = a.displayName.trim();
    }
  }

  const duedate = fields.duedate;
  if (typeof duedate === 'string' && duedate.trim().length > 0) {
    const d = duedate.trim();
    out.due_date = d.length >= 10 ? d.slice(0, 10) : d;
  }

  return out;
}
