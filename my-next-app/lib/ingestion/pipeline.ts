import { buildAnchorLinkEvent, parseAnchorLinkBody } from '@/lib/ingestion/anchor-link';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { buildDlqEvent } from '@/lib/ingestion/dlq';
import { IngestionValidationError } from '@/lib/ingestion/errors';
import { normalizeJiraWebhook } from '@/lib/ingestion/jira/normalize';
import { normalizeSlackWebhook } from '@/lib/ingestion/slack/normalize';
import { verifySlackRequest } from '@/lib/ingestion/slack/verify';

export type IngestJsonResponse =
  | { status: 200; duplicate: boolean; ingestSeq?: string }
  | { status: 200; dlq: true; errorCode: string }
  | { status: 200; challenge: string }
  | { status: number; error: string };

export async function ingestSlackFromHttp(args: {
  rawBody: string;
  headers: Headers;
}): Promise<IngestJsonResponse> {
  const secret = process.env.SLACK_SIGNING_SECRET;
  if (secret) {
    const ok = verifySlackRequest({
      signingSecret: secret,
      rawBody: args.rawBody,
      slackSignature: args.headers.get('x-slack-signature'),
      slackTimestamp: args.headers.get('x-slack-request-timestamp'),
    });
    if (!ok) {
      return { status: 401, error: 'slack_signature_invalid' };
    }
  }

  if (args.rawBody.length === 0) {
    return ingestSlackInvalidJson(args.rawBody);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(args.rawBody);
  } catch {
    return ingestSlackInvalidJson(args.rawBody);
  }

  // Respond to Slack endpoint registration challenge before normalization.
  if (typeof parsed === 'object' && parsed !== null) {
    const p = parsed as Record<string, unknown>;
    if (p.type === 'url_verification' && typeof p.challenge === 'string') {
      return { status: 200, challenge: p.challenge };
    }
  }

  const repo = new EventLogRepository();
  try {
    const event = normalizeSlackWebhook(parsed);
    const row = await repo.append(event);
    return {
      status: 200,
      duplicate: row === null,
      ingestSeq: row === null ? undefined : row.ingestSeq.toString(),
    };
  } catch (e) {
    if (e instanceof IngestionValidationError) {
      const raw =
        typeof parsed === 'object' && parsed !== null
          ? JSON.stringify(parsed)
          : args.rawBody;
      try {
        await repo.append(buildDlqEvent('slack', e.code, e.message, raw));
      } catch (dlqErr) {
        console.error('[ingest/slack] DLQ write failed', { code: e.code, dlqErr });
      }
      return { status: 200, dlq: true, errorCode: e.code };
    }
    throw e;
  }
}

export async function ingestJiraFromHttp(args: {
  rawBody: string;
  headers: Headers;
}): Promise<IngestJsonResponse> {
  const shared = process.env.JIRA_WEBHOOK_SECRET;
  if (shared) {
    if (args.headers.get('x-weve-jira-secret') !== shared) {
      return { status: 401, error: 'jira_webhook_secret_invalid' };
    }
  }

  if (args.rawBody.length === 0) {
    return ingestJiraInvalidJson(args.rawBody);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(args.rawBody);
  } catch {
    return ingestJiraInvalidJson(args.rawBody);
  }

  const repo = new EventLogRepository();
  try {
    const event = normalizeJiraWebhook(parsed);
    const row = await repo.append(event);
    return {
      status: 200,
      duplicate: row === null,
      ingestSeq: row === null ? undefined : row.ingestSeq.toString(),
    };
  } catch (e) {
    if (e instanceof IngestionValidationError) {
      const raw =
        typeof parsed === 'object' && parsed !== null
          ? JSON.stringify(parsed)
          : args.rawBody;
      try {
        await repo.append(buildDlqEvent('jira', e.code, e.message, raw));
      } catch (dlqErr) {
        console.error('[ingest/jira] DLQ write failed', { code: e.code, dlqErr });
      }
      return { status: 200, dlq: true, errorCode: e.code };
    }
    throw e;
  }
}

export async function ingestAnchorLinkFromHttp(args: {
  rawBody: string;
  headers: Headers;
}): Promise<IngestJsonResponse> {
  const secret = process.env.ANCHOR_LINK_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV !== 'test') {
      return { status: 503, error: 'anchor_link_secret_not_configured' };
    }
  } else {
    if (args.headers.get('x-weve-anchor-secret') !== secret) {
      return { status: 401, error: 'anchor_link_secret_invalid' };
    }
  }

  if (args.rawBody.length === 0) {
    return { status: 400, error: 'empty_body' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(args.rawBody);
  } catch {
    return { status: 400, error: 'invalid_json' };
  }

  const repo = new EventLogRepository();
  try {
    const { targetSignalId, jiraId } = parseAnchorLinkBody(parsed);
    const target = await repo.readBySignalId(targetSignalId);
    if (target === null) {
      return { status: 404, error: 'anchor_target_not_found' };
    }
    const event = buildAnchorLinkEvent({
      target,
      jiraId,
      eventTimestamp: new Date(),
    });
    const row = await repo.append(event);
    return {
      status: 200,
      duplicate: row === null,
      ingestSeq: row === null ? undefined : row.ingestSeq.toString(),
    };
  } catch (e) {
    if (e instanceof IngestionValidationError) {
      return { status: 400, error: e.code };
    }
    throw e;
  }
}

async function ingestSlackInvalidJson(rawBody: string): Promise<IngestJsonResponse> {
  const repo = new EventLogRepository();
  await repo.append(
    buildDlqEvent(
      'slack',
      'INGEST_INVALID_JSON',
      'Request body is not valid JSON',
      rawBody,
    ),
  );
  return { status: 200, dlq: true, errorCode: 'INGEST_INVALID_JSON' };
}

async function ingestJiraInvalidJson(rawBody: string): Promise<IngestJsonResponse> {
  const repo = new EventLogRepository();
  await repo.append(
    buildDlqEvent(
      'jira',
      'INGEST_INVALID_JSON',
      'Request body is not valid JSON',
      rawBody,
    ),
  );
  return { status: 200, dlq: true, errorCode: 'INGEST_INVALID_JSON' };
}

export function jsonResponseForIngest(result: IngestJsonResponse): Response {
  if ('challenge' in result) {
    return Response.json({ challenge: result.challenge }, { status: 200 });
  }
  if ('error' in result) {
    return Response.json({ error: result.error }, { status: result.status });
  }
  return Response.json(result, { status: 200 });
}
