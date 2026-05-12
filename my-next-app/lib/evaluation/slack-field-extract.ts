import type { FieldKey } from '@/lib/evaluation/field-key';

/**
 * Minimal heuristic extractors over Slack plain text (fixture-driven only; no NLP).
 *
 * Patterns (case-insensitive, multiline-aware):
 * - `status: <token>` — status name (single token or phrase up to newline)
 * - `assignee: <remainder>` — raw assignee substring to end-of-line trim
 * - `due: YYYY-MM-DD` or `due date: YYYY-MM-DD`
 *
 * When a field key appears on multiple lines, the **last** occurrence wins — consistent
 * with the broader "later is more authoritative" semantics of the evaluable stream.
 */
export function extractSlackFieldCandidates(text: string): Partial<Record<FieldKey, string>> {
  const out: Partial<Record<FieldKey, string>> = {};
  const trimmed = text.trim();

  const statusMatches = [...trimmed.matchAll(/\bstatus\s*:\s*(.+)$/gim)];
  if (statusMatches.length > 0) {
    const v = statusMatches[statusMatches.length - 1]?.[1]?.trim() ?? '';
    if (v.length > 0) out.status = v;
  }

  const assigneeMatches = [...trimmed.matchAll(/\bassignee\s*:\s*(.+)$/gim)];
  if (assigneeMatches.length > 0) {
    const v = assigneeMatches[assigneeMatches.length - 1]?.[1]?.trim() ?? '';
    if (v.length > 0) out.assignee = v;
  }

  const dueM = /\bdue(?:\s*date)?\s*:\s*(\d{4}-\d{2}-\d{2})\b/i.exec(text);
  if (dueM !== null && dueM[1] !== undefined) {
    out.due_date = dueM[1];
  }

  return out;
}
