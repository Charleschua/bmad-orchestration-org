import type { CanonicalEvent } from '@/lib/db/event-log/types';
import type { DriftEpochProjectionRow } from '@/lib/evaluation/epoch-types';
import { defaultConfidenceResolver } from '@/lib/evaluation/confidence';
import type { FieldKey } from '@/lib/evaluation/field-key';
import { extractSlackFieldCandidates } from '@/lib/evaluation/slack-field-extract';

import type { DriftDetailPayload, NarrativeSectionDto, SlackEvidenceItemDto } from '@/lib/drift/drift-detail-types';
import { fieldToDisplayName, resolveJiraKeyFromEvents } from '@/lib/drift/inbox-mapper';


/**
 * Badge mapping for bubbles (UX-DR5): no numeric confidence in default UI.
 * Threshold aligns with “strong” wording in UX spec — pure function (NFR1).
 */
export function signalStrengthLabel(confidence: number): 'Strong signal' | 'Weak signal' {
  const c = Number.isFinite(confidence) && confidence >= 0 ? confidence : 0;
  return c >= 0.8 ? 'Strong signal' : 'Weak signal';
}

function formatUtcCompact(d: Date): string {
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}

function readSlackText(payload: Record<string, unknown>): string {
  const t = payload.text;
  return typeof t === 'string' ? t : '';
}

/** Primary phrases from Slack for the drift field (deterministic: last distinct non-empty per message order). */
export function collectSlackFieldPhrases(evaluable: CanonicalEvent[], field: FieldKey, lastMs: number): string[] {
  const out: string[] = [];
  for (const e of evaluable) {
    if (e.eventType !== 'SlackSignalEvent') {
      continue;
    }
    if (!Number.isFinite(e.eventTimestamp.getTime())) {
      continue;
    }
    if (e.eventTimestamp.getTime() > lastMs) {
      continue;
    }
    const text = readSlackText(e.payload);
    const cand = extractSlackFieldCandidates(text)[field];
    if (cand !== undefined && cand.trim().length > 0) {
      out.push(cand.trim());
    }
  }
  return out;
}

/**
 * Builds evidence items for a drift epoch.
 * MVP evidence rule: every evaluable SlackSignalEvent with event_timestamp <= lastMs (epoch lastTransitionAtMs),
 * preserving deterministic evaluation order. Events with empty text are excluded.
 */
export function buildSlackEvidenceItems(
  evaluable: CanonicalEvent[],
  field: FieldKey,
  lastMs: number,
): SlackEvidenceItemDto[] {
  const items: SlackEvidenceItemDto[] = [];
  for (const e of evaluable) {
    if (e.eventType !== 'SlackSignalEvent') {
      continue;
    }
    if (!Number.isFinite(e.eventTimestamp.getTime())) {
      continue;
    }
    if (e.eventTimestamp.getTime() > lastMs) {
      continue;
    }
    const text = readSlackText(e.payload);
    if (text.trim().length === 0) {
      continue;
    }
    const cands = extractSlackFieldCandidates(text);
    const highlight = cands[field]?.trim() ?? '';
    const conf = defaultConfidenceResolver(e);
    items.push({
      signalId: e.signalId,
      text: text.trim(),
      timeIso: e.eventTimestamp.toISOString(),
      timeLabel: formatUtcCompact(e.eventTimestamp),
      strengthLabel: signalStrengthLabel(conf),
      highlightPhrase: highlight,
      confidence: conf,
    });
  }
  return items;
}

export function buildNarrativeSections(
  row: DriftEpochProjectionRow,
  jiraKey: string,
  evaluable: CanonicalEvent[],
): NarrativeSectionDto[] {
  const fieldName = fieldToDisplayName(row.field);
  const intent = row.intentValue?.trim() ?? '';
  const jira = row.jiraValue != null ? String(row.jiraValue).trim() : '';
  const issue = jiraKey.length > 0 ? jiraKey : 'the linked issue';
  const lastMs = Number.isFinite(row.lastTransitionAtMs) ? row.lastTransitionAtMs : Infinity;

  const whatHappened =
    intent.length > 0 && jira.length > 0
      ? `Coordinators discussed ${fieldName.toLowerCase()} in Slack around “${intent}”, while ${issue} still shows “${jira}” in Jira.`
      : intent.length > 0
        ? `Slack discussion suggests ${fieldName.toLowerCase()} “${intent}”, but Jira does not yet match.`
        : jira.length > 0
          ? `Jira currently records ${fieldName.toLowerCase()} as “${jira}”, while Slack has not pinned a clear matching value.`
          : `${fieldName} may be out of sync between the conversation and the issue tracker.`;

  const phrases = collectSlackFieldPhrases(evaluable, row.field, lastMs);
  const slackSuggested =
    phrases.length > 0
      ? `Recent Slack messages explicitly mention ${fieldName.toLowerCase()}: ${phrases
          .filter((p, i, a) => a.lastIndexOf(p) === i)
          .slice(-3)
          .map((p) => `“${p}”`)
          .join(', ')}.`
      : 'No single line in Slack clearly labels this field; WEVE still inferred a direction from the thread.';

  const jiraShows =
    jira.length > 0
      ? `The latest Jira snapshot for this thread shows ${fieldName.toLowerCase()} as “${jira}”.`
      : 'Jira has not published a value for this field in the evaluated history.';

  const why =
    intent.length > 0 && jira.length > 0 && intent !== jira
      ? `WEVE highlighted this because the Slack-backed suggestion and Jira still disagree on ${fieldName.toLowerCase()}, using the same ordering rules as the rest of the product.`
      : `WEVE highlighted this because coordination signals for ${fieldName.toLowerCase()} have not converged yet.`;

  return [
    { id: 'what_happened', heading: 'What happened', body: whatHappened },
    { id: 'slack', heading: 'What Slack suggested', body: slackSuggested },
    { id: 'jira', heading: 'What Jira shows', body: jiraShows },
    { id: 'why_flagged', heading: 'Why WEVE flagged this', body: why },
  ];
}

export function buildDriftDetailPayload(args: {
  epochId: string;
  ruleVersion: string;
  row: DriftEpochProjectionRow;
  evaluable: CanonicalEvent[];
}): DriftDetailPayload {
  const jiraKey = resolveJiraKeyFromEvents(args.evaluable);
  const sections = buildNarrativeSections(args.row, jiraKey, args.evaluable);
  const evidence = buildSlackEvidenceItems(args.evaluable, args.row.field, args.row.lastTransitionAtMs);
  return {
    epochId: args.epochId,
    ruleVersion: args.ruleVersion,
    jiraKey,
    row: args.row,
    sections,
    evidence,
    internalStatus: args.row.status,
    field: args.row.field,
  };
}
