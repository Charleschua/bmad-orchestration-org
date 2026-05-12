/**
 * Dev-only seed: inserts two canonical events that produce one open "status" drift
 * (Jira assignee snapshot + Slack imperative status — same pattern as epoch-projection unit tests).
 *
 * Usage (from my-next-app, Postgres on 5433 per docker-compose):
 *   npm run seed:dev
 *
 * Idempotent: fixed signal UUIDs; re-run skips duplicates.
 */
import 'dotenv/config';

import { prisma } from '../lib/db/client';
import { EventLogRepository } from '../lib/db/event-log/repository';

const RULE = 'weve-rules-1';
const SCHEMA = 'weve-schema-1';
const THREAD = 'thread:seed-demo';

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL?.trim()) {
    console.error('DATABASE_URL is missing. Set it in .env (see .env.local.example).');
    process.exit(1);
  }

  const repo = new EventLogRepository();

  const t0 = new Date('2026-05-12T10:00:00.000Z');
  const t1 = new Date('2026-05-12T11:00:00.000Z');

  const rows = [
    {
      signalId: 'a0000001-0001-4001-8001-000000000001',
      eventTimestamp: t0,
      threadId: THREAD,
      jiraId: 'WEVE-DEMO',
      eventType: 'JiraEvent' as const,
      payload: { fields: { assignee: { accountId: 'u0' } } },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
    },
    {
      signalId: 'a0000002-0002-4002-8002-000000000002',
      eventTimestamp: t1,
      threadId: THREAD,
      jiraId: 'WEVE-DEMO',
      eventType: 'SlackSignalEvent' as const,
      payload: { text: 'status: Done' },
      ruleVersion: RULE,
      schemaVersion: SCHEMA,
    },
  ];

  let inserted = 0;
  for (const e of rows) {
    const r = await repo.append(e);
    if (r) inserted += 1;
  }

  if (inserted === 0) {
    console.log('Seed already present (duplicate signal_ids). Reload http://localhost:3000');
  } else {
    console.log(`Inserted ${inserted} event(s). Reload http://localhost:3000 — expect a status drift on WEVE-DEMO.`);
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
