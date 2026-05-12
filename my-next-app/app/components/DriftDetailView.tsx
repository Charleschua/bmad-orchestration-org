import Link from 'next/link';
import type { ReactNode } from 'react';

import type { DriftDetailPayload, SlackEvidenceItemDto } from '@/lib/drift/drift-detail-types';
import { fieldToDisplayName, statusToDriftLabel } from '@/lib/drift/inbox-mapper';

function slackBubbleContent(text: string, highlightPhrase: string): ReactNode {
  if (highlightPhrase.length === 0) {
    return text;
  }
  const idx = text.toLowerCase().indexOf(highlightPhrase.toLowerCase());
  if (idx < 0) {
    return text;
  }
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded bg-amber-100 px-0.5 dark:bg-amber-900/40">{highlightPhrase}</mark>
      {text.slice(idx + highlightPhrase.length)}
    </>
  );
}

function EvidenceList({ items }: { items: SlackEvidenceItemDto[] }) {
  if (items.length === 0) {
    return <p className="text-sm text-zinc-600 dark:text-zinc-400">No Slack messages in evidence window.</p>;
  }
  return (
    <ul className="flex flex-col gap-3" role="list">
      {items.map((item) => (
        <li key={item.signalId}>
          <div className="flex gap-3 rounded-lg border border-zinc-200 bg-zinc-50/80 p-3 dark:border-zinc-700 dark:bg-zinc-800/50">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-300 text-xs font-medium text-zinc-800 dark:bg-zinc-600 dark:text-zinc-100"
              aria-hidden
            >
              S
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <time dateTime={item.timeIso}>{item.timeLabel}</time>
                <span
                  className={`rounded-full px-2 py-0.5 font-medium ${
                    item.strengthLabel === 'Strong signal'
                      ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100'
                      : 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200'
                  }`}
                >
                  {item.strengthLabel}
                </span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-zinc-800 dark:text-zinc-100">
                {slackBubbleContent(item.text, item.highlightPhrase)}
              </p>
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

type Props = {
  data: DriftDetailPayload;
  forensic: boolean;
};

export function DriftDetailView({ data, forensic }: Props) {
  const label = statusToDriftLabel(data.internalStatus);
  const fieldName = fieldToDisplayName(data.field);
  const h1 =
    data.jiraKey.length > 0 ? `${fieldName} drift on ${data.jiraKey}` : `${fieldName} drift`;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <header className="border-b border-zinc-200 bg-white/80 px-6 py-4 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/80">
        <div className="mx-auto flex max-w-2xl flex-col gap-2">
          <Link
            href="/"
            className="text-sm font-medium text-zinc-600 underline underline-offset-2 hover:text-zinc-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:text-zinc-400 dark:hover:text-zinc-100"
          >
            ← Back to inbox
          </Link>
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            Drift narrative
          </p>
          <h1 className="text-xl font-semibold leading-tight">{h1}</h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Status: <span className="font-medium text-zinc-800 dark:text-zinc-200">{label}</span>
            {data.jiraKey.length > 0 ? (
              <>
                {' '}
                · Issue {data.jiraKey}
              </>
            ) : null}
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-6 py-8">
        {data.sections.map((s) => (
          <section key={s.id} className="mb-8" aria-labelledby={`hdr-${s.id}`}>
            <h2 className="mb-2 text-base font-semibold text-zinc-900 dark:text-zinc-50" id={`hdr-${s.id}`}>
              {s.heading}
            </h2>
            <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">{s.body}</p>
          </section>
        ))}

        <details className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <summary className="cursor-pointer text-sm font-medium text-zinc-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:text-zinc-100">
            View supporting evidence ({data.evidence.length}{' '}
            {data.evidence.length === 1 ? 'message' : 'messages'})
          </summary>
          <div className="mt-4 border-t border-zinc-100 pt-4 dark:border-zinc-800">
            <EvidenceList items={data.evidence} />
          </div>
        </details>

        {forensic ? (
          <details className="mt-6 rounded-lg border border-dashed border-zinc-300 bg-zinc-100/50 p-4 text-sm dark:border-zinc-600 dark:bg-zinc-900/50">
            <summary className="cursor-pointer font-medium text-zinc-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400 dark:text-zinc-300">
              Technical details
            </summary>
            <dl className="mt-3 space-y-2 font-mono text-xs text-zinc-700 dark:text-zinc-300">
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">epochId</dt>
                <dd className="break-all">{data.epochId}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">threadId</dt>
                <dd className="break-all">{data.row.threadId}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">field</dt>
                <dd>{data.field}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">epochIndex</dt>
                <dd>{data.row.epochIndex}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">internalStatus</dt>
                <dd>{data.internalStatus}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">epochConfidence</dt>
                <dd>{data.row.epochConfidence}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">ruleVersion</dt>
                <dd>{data.ruleVersion}</dd>
              </div>
              <div>
                <dt className="text-zinc-500 dark:text-zinc-500">per-message confidence</dt>
                <dd>
                  <ul className="mt-1 list-inside list-disc">
                    {data.evidence.map((e) => (
                      <li key={e.signalId}>
                        {e.signalId.slice(0, 8)}… = {e.confidence}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            </dl>
          </details>
        ) : null}
      </main>
    </div>
  );
}
