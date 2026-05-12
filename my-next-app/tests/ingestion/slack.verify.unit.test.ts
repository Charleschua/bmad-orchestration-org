import { createHmac } from 'node:crypto';
import { verifySlackRequest } from '@/lib/ingestion/slack/verify';

function makeSignature(secret: string, ts: string, body: string): string {
  const sigBase = `v0:${ts}:${body}`;
  return `v0=${createHmac('sha256', secret).update(sigBase).digest('hex')}`;
}

const SECRET = 'test-signing-secret';
const BODY = 'test body content';

describe('verifySlackRequest', () => {
  it('returns true for a valid signature within the skew window', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = makeSignature(SECRET, ts, BODY);
    expect(verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: sig, slackTimestamp: ts })).toBe(true);
  });

  it('returns false for a tampered signature', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    expect(
      verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: 'v0=badhash', slackTimestamp: ts }),
    ).toBe(false);
  });

  it('returns false when slackSignature is null', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    expect(verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: null, slackTimestamp: ts })).toBe(false);
  });

  it('returns false when slackTimestamp is null', () => {
    const sig = makeSignature(SECRET, '1715000000', BODY);
    expect(verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: sig, slackTimestamp: null })).toBe(false);
  });

  it('returns false for a replayed request (timestamp exceeds skew)', () => {
    const oldTs = String(Math.floor(Date.now() / 1000) - 400);
    const sig = makeSignature(SECRET, oldTs, BODY);
    expect(
      verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: sig, slackTimestamp: oldTs, maxSkewSeconds: 300 }),
    ).toBe(false);
  });

  it('returns false for a timestamp with trailing non-numeric characters', () => {
    const ts = '1715000000abc';
    const sig = makeSignature(SECRET, ts, BODY);
    expect(verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: sig, slackTimestamp: ts })).toBe(false);
  });

  it('returns false when the signing secret does not match', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = makeSignature('wrong-secret', ts, BODY);
    expect(verifySlackRequest({ signingSecret: SECRET, rawBody: BODY, slackSignature: sig, slackTimestamp: ts })).toBe(false);
  });
});
