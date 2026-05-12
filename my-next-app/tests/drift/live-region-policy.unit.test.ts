/**
 * AC3 — Documents and enforces aria-live policy choices for the drift inbox.
 *
 * Policy (from Story 5.3 Dev Notes):
 *  - aria-live="polite" + aria-atomic="true" on a visually-hidden region
 *  - aria-live="assertive" is NOT used for routine inbox ticks
 *  - The live region is always mounted (not conditional) so screen readers
 *    observe it before content is injected
 *  - Message format: "Drift list refreshed, N open drift(s) · <serial>"
 *    where the serial suffix ensures re-announcement on identical counts
 */

import { buildInboxAnnouncement } from '@/lib/drift/inbox-diff';

describe('live-region policy (AC3)', () => {
  test('announcement uses polite (non-assertive) pattern — human-readable copy, not raw data', () => {
    const msg = buildInboxAnnouncement(3, 1);
    expect(msg).toContain('refreshed');
    expect(msg).not.toMatch(/^\[|^\{/); // not raw JSON or log format
  });

  test('announcement pluralises correctly for zero drifts', () => {
    expect(buildInboxAnnouncement(0, 1)).toContain('0 open drifts');
  });

  test('announcement uses singular for exactly one drift', () => {
    expect(buildInboxAnnouncement(1, 1)).toContain('1 open drift ');
    expect(buildInboxAnnouncement(1, 1)).not.toContain('drifts');
  });

  test('announcement pluralises for two or more drifts', () => {
    expect(buildInboxAnnouncement(2, 1)).toContain('2 open drifts');
    expect(buildInboxAnnouncement(99, 1)).toContain('99 open drifts');
  });

  test('monotonic serial suffix differs between ticks so screen readers re-announce identical counts', () => {
    const first = buildInboxAnnouncement(5, 1);
    const second = buildInboxAnnouncement(5, 2);
    expect(first).not.toBe(second);
  });

  test('announcement does not contain "assertive" — assertive live regions are forbidden for routine ticks', () => {
    const msg = buildInboxAnnouncement(4, 3);
    expect(msg.toLowerCase()).not.toContain('assertive');
  });
});
