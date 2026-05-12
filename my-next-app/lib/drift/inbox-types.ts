/** JSON shape for Drift Inbox cards — no internal-only jargon in visible strings. */
export type DriftInboxSeverity = 'low' | 'medium' | 'high';

export type DriftInboxItemDto = {
  /** Stable id for routing; not shown as primary copy. */
  id: string;
  jiraKey: string;
  title: string;
  summary: string;
  severity: DriftInboxSeverity;
  /** UX-DR7 mapped lifecycle label for the open drift. */
  statusLabel: string;
  suggestedAction: string;
};

export type DriftInboxResponseBody = {
  ruleVersion: string;
  drifts: DriftInboxItemDto[];
};
