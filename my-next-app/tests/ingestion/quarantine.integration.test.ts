import { prisma } from '@/lib/db/client';
import { EventLogRepository } from '@/lib/db/event-log/repository';
import { filterEvaluableEvents } from '@/lib/evaluation/quarantine-eligibility';
import { buildAnchorLinkEvent } from '@/lib/ingestion/anchor-link';
import { ingestAnchorLinkFromHttp, ingestSlackFromHttp } from '@/lib/ingestion/pipeline';

describe('quarantine + anchor link (integration)', () => {
  const repo = new EventLogRepository();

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

  const slackNoJira = JSON.stringify({
    type: 'event_callback',
    team_id: 'T1',
    event: {
      type: 'message',
      channel: 'C1',
      text: 'no issue key here',
      ts: '1715000000.000100',
    },
  });

  it('readEvaluableForThread excludes quarantined slack until anchor link appended', async () => {
    const ingest = await ingestSlackFromHttp({
      rawBody: slackNoJira,
      headers: new Headers(),
    });
    expect(ingest).toMatchObject({ status: 200, duplicate: false });

    const threadId = 'slack:T1:C1:1715000000.000100';
    const all = await repo.readByThread(threadId);
    expect(all).toHaveLength(1);
    expect(all[0]!.eventType).toBe('SlackSignalEvent');
    expect(all[0]!.jiraId).toBeNull();

    const eval0 = await repo.readEvaluableForThread(threadId);
    expect(eval0).toHaveLength(0);

    const slackEv = all[0]!;
    const linkEvent = buildAnchorLinkEvent({
      target: slackEv,
      jiraId: 'WEVE-9',
      eventTimestamp: new Date('2026-05-10T12:00:00.000Z'),
    });
    const appended = await repo.append(linkEvent);
    expect(appended).not.toBeNull();

    const eval1 = await repo.readEvaluableForThread(threadId);
    expect(eval1).toHaveLength(2);
    expect(eval1.map((e) => e.eventType)).toEqual(['SlackSignalEvent', 'SignalAnchorLinkEvent']);
  });

  it('duplicate anchor link is idempotent', async () => {
    await ingestSlackFromHttp({ rawBody: slackNoJira, headers: new Headers() });
    const threadId = 'slack:T1:C1:1715000000.000100';
    const slackEv = (await repo.readByThread(threadId))[0]!;
    const linkEvent = buildAnchorLinkEvent({
      target: slackEv,
      jiraId: 'WEVE-9',
      eventTimestamp: new Date('2026-05-10T12:00:00.000Z'),
    });
    const a = await repo.append(linkEvent);
    const b = await repo.append(linkEvent);
    expect(a).not.toBeNull();
    expect(b).toBeNull();
    expect(await prisma.event_log.count()).toBe(2);
  });

  it('replay: filterEvaluableEvents is deterministic on the same ordered canonical rows', async () => {
    await ingestSlackFromHttp({ rawBody: slackNoJira, headers: new Headers() });
    const threadId = 'slack:T1:C1:1715000000.000100';
    let ordered = await repo.readByThread(threadId);
    const slackEv = ordered[0]!;
    await repo.append(
      buildAnchorLinkEvent({
        target: slackEv,
        jiraId: 'WEVE-9',
        eventTimestamp: new Date('2026-05-10T12:00:00.000Z'),
      }),
    );
    ordered = await repo.readByThread(threadId);
    const once = filterEvaluableEvents(ordered);
    const twice = filterEvaluableEvents([...ordered]);
    expect(twice.map((e) => e.signalId)).toEqual(once.map((e) => e.signalId));
  });

  it('ingestAnchorLinkFromHttp appends link via API', async () => {
    await ingestSlackFromHttp({ rawBody: slackNoJira, headers: new Headers() });
    const threadId = 'slack:T1:C1:1715000000.000100';
    const targetId = (await repo.readByThread(threadId))[0]!.signalId;
    const body = JSON.stringify({ targetSignalId: targetId, jiraId: 'WEVE-9' });
    const r = await ingestAnchorLinkFromHttp({
      rawBody: body,
      headers: new Headers(),
    });
    expect(r).toMatchObject({ status: 200, duplicate: false });
    expect(await prisma.event_log.count()).toBe(2);
  });

  it('ingestAnchorLinkFromHttp rejects when ANCHOR_LINK_SECRET mismatch', async () => {
    const prev = process.env.ANCHOR_LINK_SECRET;
    try {
      process.env.ANCHOR_LINK_SECRET = 's3cr3t';
      await ingestSlackFromHttp({ rawBody: slackNoJira, headers: new Headers() });
      const targetId = (await repo.readByThread('slack:T1:C1:1715000000.000100'))[0]!.signalId;
      const body = JSON.stringify({ targetSignalId: targetId, jiraId: 'WEVE-9' });
      const bad = await ingestAnchorLinkFromHttp({
        rawBody: body,
        headers: new Headers(),
      });
      expect(bad).toEqual({ status: 401, error: 'anchor_link_secret_invalid' });
    } finally {
      process.env.ANCHOR_LINK_SECRET = prev;
    }
  });
});
