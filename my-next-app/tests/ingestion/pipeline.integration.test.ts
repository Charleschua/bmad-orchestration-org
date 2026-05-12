import { prisma } from '@/lib/db/client';
import {
  ingestAnchorLinkFromHttp,
  ingestJiraFromHttp,
  ingestSlackFromHttp,
} from '@/lib/ingestion/pipeline';

describe('ingestion pipeline (integration)', () => {
  beforeAll(() => {
    if (!process.env.DATABASE_URL_TEST) {
      throw new Error(
        'DATABASE_URL_TEST is not set. Integration tests require a dedicated test database — never run against DATABASE_URL directly.',
      );
    }
  });

  beforeEach(async () => {
    await prisma.$executeRaw`TRUNCATE TABLE event_log RESTART IDENTITY CASCADE`;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const slackOk = JSON.stringify({
    type: 'event_callback',
    team_id: 'T1',
    event: {
      type: 'message',
      channel: 'C1',
      text: 'WEVE-1 ok',
      ts: '1715000000.000100',
    },
  });

  it('ingests a SlackSignalEvent', async () => {
    const r = await ingestSlackFromHttp({
      rawBody: slackOk,
      headers: new Headers(),
    });
    expect(r).toMatchObject({ status: 200, duplicate: false });
    const rows = await prisma.event_log.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.event_type).toBe('SlackSignalEvent');
  });

  it('treats duplicate Slack delivery as idempotent', async () => {
    const headers = new Headers();
    const a = await ingestSlackFromHttp({ rawBody: slackOk, headers });
    const b = await ingestSlackFromHttp({ rawBody: slackOk, headers });
    expect(a).toMatchObject({ status: 200, duplicate: false });
    expect(b).toMatchObject({ status: 200, duplicate: true });
    expect(await prisma.event_log.count()).toBe(1);
  });

  it('appends DLQ SystemGeneratedEvent for invalid Slack envelope (good rows preserved)', async () => {
    await ingestSlackFromHttp({ rawBody: slackOk, headers: new Headers() });
    const bad = await ingestSlackFromHttp({
      rawBody: JSON.stringify({
        type: 'event_callback',
        team_id: 'T1',
        event: {
          type: 'message',
          channel: 'C1',
          text: 'x',
          ts: 'not-a-number',
        },
      }),
      headers: new Headers(),
    });
    expect(bad).toMatchObject({
      status: 200,
      dlq: true,
      errorCode: 'INGEST_SLACK_EVENT',
    });
    expect(await prisma.event_log.count()).toBe(2);
    const dlqRow = await prisma.event_log.findFirst({
      where: { thread_id: 'dlq:ingestion:slack', event_type: 'SystemGeneratedEvent' },
    });
    expect(dlqRow).not.toBeNull();
    const payload = dlqRow!.payload as Record<string, unknown>;
    expect(payload.subsystem).toBe('ingestion_dlq');
    expect(payload.errorCode).toBe('INGEST_SLACK_EVENT');
  });

  it('appends DLQ for non-JSON body', async () => {
    const r = await ingestSlackFromHttp({
      rawBody: 'NOT JSON {{{',
      headers: new Headers(),
    });
    expect(r).toMatchObject({
      status: 200,
      dlq: true,
      errorCode: 'INGEST_INVALID_JSON',
    });
  });

  it('ingests a JiraEvent', async () => {
    const raw = JSON.stringify({
      webhookEvent: 'jira:issue_updated',
      timestamp: 1715000000456,
      issue: {
        key: 'WEVE-2',
        fields: {
          summary: 'x',
          status: { name: 'To Do', id: '1' },
        },
      },
    });
    const r = await ingestJiraFromHttp({ rawBody: raw, headers: new Headers() });
    expect(r).toMatchObject({ status: 200, duplicate: false });
    const row = await prisma.event_log.findFirst({
      where: { jira_id: 'WEVE-2' },
    });
    expect(row?.event_type).toBe('JiraEvent');
  });

  it('treats duplicate Jira delivery as idempotent (AC #1)', async () => {
    const raw = JSON.stringify({
      webhookEvent: 'jira:issue_updated',
      timestamp: 1715000000456,
      issue: {
        key: 'WEVE-3',
        fields: {
          summary: 'dup test',
          status: { name: 'To Do', id: '1' },
        },
      },
    });
    const headers = new Headers();
    const a = await ingestJiraFromHttp({ rawBody: raw, headers });
    const b = await ingestJiraFromHttp({ rawBody: raw, headers });
    expect(a).toMatchObject({ status: 200, duplicate: false });
    expect(b).toMatchObject({ status: 200, duplicate: true });
    expect(await prisma.event_log.count()).toBe(1);
  });

  it('duplicate deliveries never append a DLQ row (AC #1)', async () => {
    const headers = new Headers();
    await ingestSlackFromHttp({ rawBody: slackOk, headers });
    await ingestSlackFromHttp({ rawBody: slackOk, headers });
    await ingestSlackFromHttp({ rawBody: slackOk, headers });

    const total = await prisma.event_log.count();
    expect(total).toBe(1);

    const dlqRows = await prisma.event_log.findMany({
      where: { event_type: 'SystemGeneratedEvent' },
    });
    expect(dlqRows).toHaveLength(0);
  });

  it('duplicate anchor-link delivery is idempotent (no DLQ row) (AC #1)', async () => {
    await ingestSlackFromHttp({ rawBody: slackOk, headers: new Headers() });
    const row = await prisma.event_log.findFirst({ where: { event_type: 'SlackSignalEvent' } });
    const body = JSON.stringify({ targetSignalId: row!.signal_id, jiraId: 'WEVE-99' });
    const a = await ingestAnchorLinkFromHttp({ rawBody: body, headers: new Headers() });
    const b = await ingestAnchorLinkFromHttp({ rawBody: body, headers: new Headers() });
    expect(a).toMatchObject({ status: 200, duplicate: false });
    expect(b).toMatchObject({ status: 200, duplicate: true });
    expect(await prisma.event_log.count()).toBe(2);
    expect(await prisma.event_log.count({ where: { event_type: 'SystemGeneratedEvent' } })).toBe(0);
  });
});
