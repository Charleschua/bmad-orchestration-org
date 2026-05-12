import { IngestionValidationError } from '@/lib/ingestion/errors';
import { normalizeSlackWebhook } from '@/lib/ingestion/slack/normalize';

const BASE = {
  type: 'event_callback',
  team_id: 'T0ABC',
  event: {
    type: 'message',
    channel: 'C1',
    user: 'U9',
    text: 'Please update PROJ-123 — done',
    ts: '1715000000.001500',
    thread_ts: '1715000000.001500',
  },
};

describe('normalizeSlackWebhook', () => {
  it('maps Slack event_callback to SlackSignalEvent with anchor metadata', () => {
    const ts = BASE.event.ts;
    const e = normalizeSlackWebhook(BASE);
    expect(e.eventType).toBe('SlackSignalEvent');
    expect(e.threadId).toBe(`slack:T0ABC:C1:${ts}`);
    expect(e.jiraId).toBe('PROJ-123');
    expect(e.payload.anchor).toEqual({ jiraKeys: ['PROJ-123'], primaryJiraKey: 'PROJ-123' });
    expect('quarantine' in e.payload).toBe(false);
    expect(e.eventTimestamp.getTime()).toBe(Math.floor(parseFloat(ts) * 1000));
  });

  it('produces null jiraId and empty jiraKeys when text has no Jira issue reference', () => {
    const body = { ...BASE, event: { ...BASE.event, text: 'just a regular message' } };
    const e = normalizeSlackWebhook(body);
    expect(e.jiraId).toBeNull();
    expect(e.payload.anchor).toEqual({ jiraKeys: [], primaryJiraKey: null });
    expect(e.payload.quarantine).toEqual({ state: 'active', reason: 'no_jira_anchor' });
  });

  it('uses ts as threadId suffix when thread_ts is absent', () => {
    const { thread_ts: _omit, ...eventWithoutThread } = BASE.event;
    const body = { ...BASE, event: eventWithoutThread };
    const e = normalizeSlackWebhook(body);
    expect(e.threadId).toBe(`slack:T0ABC:C1:${BASE.event.ts}`);
  });

  it('falls back to ts when thread_ts is an empty string', () => {
    const body = { ...BASE, event: { ...BASE.event, thread_ts: '' } };
    const e = normalizeSlackWebhook(body);
    expect(e.threadId).toBe(`slack:T0ABC:C1:${BASE.event.ts}`);
  });

  it('rejects non event_callback type', () => {
    expect(() =>
      normalizeSlackWebhook({ type: 'url_verification', challenge: 'x' }),
    ).toThrow(IngestionValidationError);
  });

  it('rejects null body', () => {
    expect(() => normalizeSlackWebhook(null)).toThrow(IngestionValidationError);
  });

  it('rejects missing team_id', () => {
    const { team_id: _omit, ...body } = BASE as Record<string, unknown>;
    expect(() => normalizeSlackWebhook(body)).toThrow(IngestionValidationError);
  });

  it('rejects empty team_id', () => {
    expect(() => normalizeSlackWebhook({ ...BASE, team_id: '' })).toThrow(IngestionValidationError);
  });

  it('rejects missing event.channel', () => {
    const { channel: _omit, ...eventNoChannel } = BASE.event;
    expect(() => normalizeSlackWebhook({ ...BASE, event: eventNoChannel })).toThrow(IngestionValidationError);
  });

  it('rejects missing event.ts', () => {
    const { ts: _omit, ...eventNoTs } = BASE.event;
    expect(() => normalizeSlackWebhook({ ...BASE, event: eventNoTs })).toThrow(IngestionValidationError);
  });

  it('rejects non-numeric event.ts', () => {
    expect(() =>
      normalizeSlackWebhook({ ...BASE, event: { ...BASE.event, ts: 'not-a-number' } }),
    ).toThrow(IngestionValidationError);
  });

  it('signal_id is deterministic for identical events', () => {
    const e1 = normalizeSlackWebhook(BASE);
    const e2 = normalizeSlackWebhook(BASE);
    expect(e1.signalId).toBe(e2.signalId);
  });
});
