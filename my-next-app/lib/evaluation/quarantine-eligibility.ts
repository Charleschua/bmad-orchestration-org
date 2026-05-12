import type { CanonicalEvent } from '@/lib/db/event-log/types';

/**
 * True when this Slack canonical row stays out of evaluable streams until a
 * {@link SignalAnchorLinkEvent} with {@code payload.targetSignalId = signal_id} releases it.
 *
 * Mirrors FR5/Epic 2: null `jira_id` Slack rows remain quarantine-pending for evaluation.
 */
export function isSlackQuarantinedPendingLink(e: CanonicalEvent): boolean {
  if (e.eventType !== 'SlackSignalEvent') {
    return false;
  }
  return e.jiraId === null;
}

/**
 * @deprecated Prefer {@link isSlackQuarantinedPendingLink} — identical semantics retained for callers/tests.
 */
export function slackNeedsQuarantineRelease(e: CanonicalEvent): boolean {
  return isSlackQuarantinedPendingLink(e);
}

/**
 * Ordered stream: same comparator as {@link EventLogRepository.readByThread}
 * (`event_timestamp` ASC, `signal_id` ASC).
 */
export function compareEventsForEvaluationOrder(a: CanonicalEvent, b: CanonicalEvent): number {
  const ta = a.eventTimestamp.getTime();
  const tb = b.eventTimestamp.getTime();
  if (ta !== tb) {
    return ta - tb;
  }
  return a.signalId.localeCompare(b.signalId);
}

/** Sort a copy **in-place** semantics avoided — returns a sorted shallow copy for evaluation/reducer callers. */
export function sortEventsForEvaluation(events: CanonicalEvent[]): CanonicalEvent[] {
  return [...events].sort(compareEventsForEvaluationOrder);
}

/**
 * Evaluable replay stream: keeps quarantined Slack rows out until releasing anchor link rows are present.
 *
 * See {@link isSlackQuarantinedPendingLink}: only that predicate decides Slack quarantine-pending eligibility.
 */
export function filterEvaluableEvents(ordered: CanonicalEvent[]): CanonicalEvent[] {
  const released = new Set<string>();
  for (const e of ordered) {
    if (e.eventType === 'SignalAnchorLinkEvent') {
      const tid = e.payload.targetSignalId;
      if (typeof tid === 'string') {
        released.add(tid);
      } else if (tid !== undefined && tid !== null) {
        console.warn(
          `[quarantine] SignalAnchorLinkEvent signal_id=${e.signalId} has non-string payload.targetSignalId (${typeof tid}) — quarantine release skipped`,
        );
      }
    }
  }

  return ordered.filter((e) => {
    if (!isSlackQuarantinedPendingLink(e)) {
      return true;
    }
    return released.has(e.signalId);
  });
}
