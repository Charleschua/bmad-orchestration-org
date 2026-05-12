import { createHmac, timingSafeEqual } from 'node:crypto';

/** https://api.slack.com/authentication/verifying-requests-from-slack */
export function verifySlackRequest(args: {
  signingSecret: string;
  rawBody: string;
  slackSignature: string | null;
  slackTimestamp: string | null;
  maxSkewSeconds?: number;
}): boolean {
  const { signingSecret, rawBody, slackSignature, slackTimestamp } = args;
  const skew = args.maxSkewSeconds ?? 60 * 5;
  if (!slackSignature || !slackTimestamp) return false;
  const ts = Number(slackTimestamp);
  if (!Number.isFinite(ts) || !/^\d+$/.test(slackTimestamp)) return false;
  if (Math.abs(Date.now() / 1000 - ts) > skew) return false;

  const sigBase = `v0:${slackTimestamp}:${rawBody}`;
  const hmac = createHmac('sha256', signingSecret).update(sigBase).digest('hex');
  const expected = `v0=${hmac}`;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(slackSignature, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
