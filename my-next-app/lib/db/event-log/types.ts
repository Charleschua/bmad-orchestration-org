/**
 * Stored event_type discriminator strings (append-only event log layer).
 */
export type EventType =
  | 'SlackSignalEvent'
  | 'JiraEvent'
  | 'SystemGeneratedEvent'
  | 'OverrideEvent'
  /** PRD §10 operator commands (Epic 4); minted via operator API (distinct from interim `OverrideEvent` test stubs). */
  | 'ManualVerifyEvent'
  | 'ManualDismissEvent'
  | 'ManualReconcileEvent'
  | 'SignalAnchorLinkEvent';

export interface CanonicalEvent {
  ingestSeq: bigint;
  signalId: string;
  eventTimestamp: Date;
  threadId: string;
  jiraId: string | null;
  eventType: EventType;
  payload: Record<string, unknown>;
  ruleVersion: string;
  schemaVersion: string;
  merkleHash: string | null;
  ingestedAt: Date;
}

/** Caller-supplied payload for new events; ingest_seq / ingested_at / merkle_hash are system-owned. */
export type NewEvent = Omit<CanonicalEvent, 'ingestSeq' | 'ingestedAt' | 'merkleHash'>;
