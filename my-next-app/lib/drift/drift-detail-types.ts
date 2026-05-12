import type { DriftEpochProjectionRow, EpochStatus } from '@/lib/evaluation/epoch-types';
import type { FieldKey } from '@/lib/evaluation/field-key';

export type NarrativeSectionDto = {
  id: 'what_happened' | 'slack' | 'jira' | 'why_flagged';
  /** Display heading shown in the section UI. */
  heading: string;
  body: string;
};

export type SlackEvidenceItemDto = {
  signalId: string;
  /** Plain message text (no JSON). */
  text: string;
  /** ISO 8601 timestamp for the HTML `dateTime` attribute. */
  timeIso: string;
  /** Human-readable UTC display label for the bubble. */
  timeLabel: string;
  strengthLabel: 'Strong signal' | 'Weak signal';
  /** Substring of `text` to wrap with emphasis in UI; empty if none. */
  highlightPhrase: string;
  /** Per-event confidence for forensic panel only. */
  confidence: number;
};

export type DriftDetailPayload = {
  epochId: string;
  ruleVersion: string;
  /** Latest non-empty Jira key on evaluable stream, or empty. */
  jiraKey: string;
  row: DriftEpochProjectionRow;
  sections: NarrativeSectionDto[];
  evidence: SlackEvidenceItemDto[];
  /** Internal status for forensic / muted chip. */
  internalStatus: EpochStatus;
  field: FieldKey;
};
