'use client';

import { useEffect, useRef, useState } from 'react';

import { buildInboxAnnouncement, driftIdsToPulse } from '@/lib/drift/inbox-diff';
import {
  buildIntegrityTechnicalDetails,
  INTEGRITY_PRIMARY_FAILED,
} from '@/lib/drift/integrity-messaging';
import type { DriftInboxItemDto } from '@/lib/drift/inbox-types';
import type { IntegritySummaryBody } from '@/lib/drift/load-integrity-summary';

import { DriftInbox } from './DriftInbox';

function IntegrityCalmBanner({ integrity }: { integrity: IntegritySummaryBody }) {
  if (!integrity.anyFailed) {
    return null;
  }
  const technical = buildIntegrityTechnicalDetails(integrity.threads);
  return (
    <div
      className="rounded-lg border border-amber-200 bg-amber-50/90 px-4 py-3 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100"
      role="region"
      aria-label="Data integrity notice"
    >
      <p className="text-sm leading-relaxed">{INTEGRITY_PRIMARY_FAILED}</p>
      {technical.length > 0 ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-medium text-amber-900 underline-offset-2 hover:underline dark:text-amber-50">
            Technical details
          </summary>
          <pre className="mt-2 max-h-40 overflow-auto rounded border border-amber-200/80 bg-white/60 p-2 text-xs dark:border-amber-900/50 dark:bg-zinc-950/60">
            {technical}
          </pre>
        </details>
      ) : null}
    </div>
  );
}

type Props = {
  initialDrifts: DriftInboxItemDto[];
  initialError: string | null;
  ruleVersion: string;
  threadLimit: number;
  integrity: IntegritySummaryBody;
};

/**
 * Live inbox: `EventSource` on `GET /api/drifts/inbox/stream`, event `drift_inbox`.
 * Does not call scrollIntoView, scrollTo, or focus on update (UX-DR8).
 */
export function DriftInboxLive({
  initialDrifts,
  initialError,
  ruleVersion,
  threadLimit,
  integrity,
}: Props) {
  const [drifts, setDrifts] = useState<DriftInboxItemDto[]>(initialDrifts);
  const [error, setError] = useState<string | null>(initialError);
  const [pulseIds, setPulseIds] = useState<ReadonlySet<string>>(() => new Set());
  const [liveAnnounce, setLiveAnnounce] = useState('');
  const pulseClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announceSerial = useRef(0);
  /**
   * Tracks the last-rendered drifts for stable-order merge and fingerprint diff.
   * A ref avoids stale-closure issues without adding `drifts` to effect deps.
   */
  const prevDriftsRef = useRef<DriftInboxItemDto[]>(initialDrifts);

  useEffect(() => {
    if (initialError !== null) {
      return;
    }

    const u = new URL('/api/drifts/inbox/stream', window.location.origin);
    u.searchParams.set('ruleVersion', ruleVersion);
    u.searchParams.set('threadLimit', String(threadLimit));

    const es = new EventSource(u.toString());

    const onInbox = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as { drifts?: DriftInboxItemDto[] };
        if (!Array.isArray(data.drifts)) {
          return;
        }
        const incoming = data.drifts;

        /**
         * Stabilize card order: keep existing rows in their current positions,
         * append genuinely new items at the end. Prevents keyboard-order reshuffling
         * on each tick (Task 2 explicit prohibition).
         */
        const prev = prevDriftsRef.current;
        const incomingMap = new Map(incoming.map((d) => [d.id, d]));
        const prevIdSet = new Set(prev.map((d) => d.id));
        const stable = prev.filter((d) => incomingMap.has(d.id)).map((d) => incomingMap.get(d.id)!);
        const newItems = incoming.filter((d) => !prevIdSet.has(d.id));
        const next = [...stable, ...newItems];

        const ids = driftIdsToPulse(prev, next);
        prevDriftsRef.current = next;
        setDrifts(next);

        if (ids.length > 0) {
          if (pulseClearRef.current !== null) {
            clearTimeout(pulseClearRef.current);
          }
          setPulseIds(new Set(ids));
          pulseClearRef.current = setTimeout(() => {
            setPulseIds(new Set());
          }, 2500);
          announceSerial.current += 1;
          setLiveAnnounce(buildInboxAnnouncement(next.length, announceSerial.current));
        }
      } catch {
        /* ignore malformed chunk */
      }
    };

    const onServerError = (ev: MessageEvent) => {
      console.warn('[DriftInboxLive] server reported stream error', ev.data);
    };

    const onTransportError = () => {
      setError('Live updates disconnected. Reload to reconnect.');
    };

    es.addEventListener('drift_inbox', onInbox);
    es.addEventListener('error', onServerError as EventListener);
    es.onerror = onTransportError;

    return () => {
      es.removeEventListener('drift_inbox', onInbox);
      es.removeEventListener('error', onServerError as EventListener);
      es.onerror = null;
      es.close();
      if (pulseClearRef.current !== null) {
        clearTimeout(pulseClearRef.current);
      }
    };
  }, [initialError, ruleVersion, threadLimit]);

  return (
    <DriftInbox
      drifts={drifts}
      error={error}
      pulseIds={pulseIds}
      integrityBanner={
        integrity.anyFailed ? <IntegrityCalmBanner integrity={integrity} /> : null
      }
      liveRegionText={liveAnnounce}
    />
  );
}
