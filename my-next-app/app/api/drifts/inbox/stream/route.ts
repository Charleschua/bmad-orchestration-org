import { EventLogRepository } from '@/lib/db/event-log/repository';
import {
  DEFAULT_INBOX_RULE_VERSION,
  DEFAULT_THREAD_LIMIT,
} from '@/lib/drift/inbox-mapper';
import type { DriftInboxResponseBody } from '@/lib/drift/inbox-types';
import { loadActiveDriftInboxItems } from '@/lib/drift/load-active-drifts';

/**
 * SSE tick interval — disposable projection re-run; not event-sourced push (MVP tradeoff).
 * Same DB read path as GET /api/drifts/inbox.
 */
export const DRIFT_INBOX_SSE_TICK_MS = 4000;
const HEARTBEAT_MS = 25_000;

export const runtime = 'nodejs';

const MAX_RULE_VERSION_LEN = 64;

function parsePositiveInt(v: string | null, fallback: number, max: number): number {
  if (v === null || v.trim() === '') {
    return fallback;
  }
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n < 1) {
    return fallback;
  }
  return Math.min(n, max);
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const envDefault = process.env.RULE_VERSION?.trim() || DEFAULT_INBOX_RULE_VERSION;
  const rawRuleVersion = url.searchParams.get('ruleVersion')?.trim() ?? '';
  const ruleVersion =
    rawRuleVersion.length > 0 && rawRuleVersion.length <= MAX_RULE_VERSION_LEN
      ? rawRuleVersion
      : envDefault;
  const threadLimit = parsePositiveInt(url.searchParams.get('threadLimit'), DEFAULT_THREAD_LIMIT, 500);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (s: string) => {
        try {
          controller.enqueue(encoder.encode(s));
        } catch {
          /* controller already closed — race between tick and onAbort */
        }
      };

      write(': connected\n\n');
      const aborted = () => req.signal.aborted;

      /* event: drift_inbox — SSE event name `drift_inbox`; data JSON matches DriftInboxResponseBody (same as GET /api/drifts/inbox). */
      const tick = () => {
        if (aborted()) {
          return;
        }
        void (async () => {
          if (aborted()) {
            return;
          }
          try {
            const repo = new EventLogRepository();
            const drifts = await loadActiveDriftInboxItems({ repo, ruleVersion, threadLimit });
            if (aborted()) {
              return;
            }
            const payload: DriftInboxResponseBody = { ruleVersion, drifts };
            write(`event: drift_inbox\ndata: ${JSON.stringify(payload)}\n\n`);
          } catch (e) {
            console.error('[api/drifts/inbox/stream] tick', e);
            if (!aborted()) {
              write(`event: error\ndata: ${JSON.stringify({ error: 'stream_tick_failed' })}\n\n`);
            }
          }
        })();
      };

      tick();
      const poll = setInterval(tick, DRIFT_INBOX_SSE_TICK_MS);

      const hb = setInterval(() => {
        if (aborted()) {
          return;
        }
        write(': ping\n\n');
      }, HEARTBEAT_MS);

      const onAbort = () => {
        req.signal.removeEventListener('abort', onAbort);
        clearInterval(poll);
        clearInterval(hb);
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      req.signal.addEventListener('abort', onAbort);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
