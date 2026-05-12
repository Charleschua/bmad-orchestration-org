import type { ReactNode } from 'react';
import Link from 'next/link';

import type { DriftInboxItemDto } from '@/lib/drift/inbox-types';

const EMPTY_PULSE_IDS: ReadonlySet<string> = new Set();

function severityClasses(sev: DriftInboxItemDto['severity']): string {
  switch (sev) {
    case 'high':
      return 'bg-red-100 text-red-900 dark:bg-red-950/50 dark:text-red-100';
    case 'medium':
      return 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-100';
    default:
      return 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100';
  }
}

type Props = {
  drifts: DriftInboxItemDto[];
  error: string | null;
  /** Soft highlight for rows that were created or changed on the last live refresh (no focus/scroll). */
  pulseIds?: ReadonlySet<string>;
  /** Rendered above the card list when integrity issues exist. */
  integrityBanner?: ReactNode;
  /** Short polite live-region text after incremental updates (assistive tech). */
  liveRegionText?: string;
};

export function DriftInbox({
  drifts,
  error,
  pulseIds = EMPTY_PULSE_IDS,
  integrityBanner = null,
  liveRegionText = '',
}: Props) {
  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="border-b border-zinc-200 bg-white/80 px-6 py-5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="relative mx-auto flex max-w-3xl flex-col gap-1">
          <a
            href="#inbox-main"
            className="absolute left-[-10000px] top-auto z-50 overflow-hidden rounded bg-white px-3 py-2 text-sm font-medium text-zinc-900 shadow-md outline outline-2 -outline-offset-2 outline-zinc-400 focus:left-4 focus:top-4 dark:bg-zinc-900 dark:text-zinc-50 dark:outline-zinc-500"
          >
            Skip to main content
          </a>
          <h1 className="text-xl font-semibold tracking-tight">Drift inbox</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Priority queue — plain language, no raw system logs.
          </p>
        </div>
      </header>

      <main id="inbox-main" className="mx-auto max-w-3xl px-6 py-8" tabIndex={-1}>
        {/* Live region always mounted so screen readers observe it before content arrives (WCAG). */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {liveRegionText}
        </div>
        {error !== null && (
          <p className="text-sm text-red-700 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
        {integrityBanner ? <div className="mb-6">{integrityBanner}</div> : null}
        {error === null && drifts.length === 0 && (
          <p className="text-sm text-zinc-600 dark:text-zinc-400">No open drifts right now.</p>
        )}
        {error === null && drifts.length > 0 && (
          <ul className="flex flex-col gap-4" aria-label="Drift cards">
            {drifts.map((d, index) => {
              const safeId = `drift-title-${d.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
              const pulse = pulseIds.has(d.id);
              return (
                <li key={d.id.length > 0 ? d.id : `drift-${index}`}>
                  <article
                    className={`rounded-xl border border-zinc-200 bg-white p-5 shadow-sm transition-shadow duration-500 dark:border-zinc-800 dark:bg-zinc-900 ${
                      pulse ? 'ring-2 ring-amber-400/70 dark:ring-amber-500/50' : ''
                    }`}
                    aria-labelledby={safeId}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <h2
                        className="text-base font-semibold leading-snug text-zinc-900 dark:text-zinc-50"
                        id={safeId}
                      >
                        {d.title}
                      </h2>
                      <span
                        className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${severityClasses(d.severity)}`}
                      >
                        {d.severity} priority
                      </span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                      {d.summary}
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                      <span className="rounded-md bg-zinc-100 px-2 py-1 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200">
                        {d.statusLabel}
                      </span>
                      <Link
                        href={`/drifts/${encodeURIComponent(d.id)}`}
                        aria-label={`${d.suggestedAction}: ${d.title}`}
                        className="font-medium text-zinc-900 underline underline-offset-4 hover:text-zinc-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:text-zinc-100 dark:hover:text-zinc-300"
                      >
                        {d.suggestedAction}
                      </Link>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
