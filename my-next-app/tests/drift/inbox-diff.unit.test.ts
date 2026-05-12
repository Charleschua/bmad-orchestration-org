import { driftIdsToPulse, driftInboxFingerprint } from '@/lib/drift/inbox-diff';
import type { DriftInboxItemDto } from '@/lib/drift/inbox-types';

function row(partial: Partial<DriftInboxItemDto> & Pick<DriftInboxItemDto, 'id'>): DriftInboxItemDto {
  return {
    jiraKey: 'K-1',
    title: 'T',
    summary: 'S',
    severity: 'low',
    statusLabel: 'Open',
    suggestedAction: 'Review',
    ...partial,
  };
}

describe('inbox-diff', () => {
  test('driftInboxFingerprint is stable for same fields', () => {
    const a = row({ id: 'e1' });
    const b = row({ id: 'e1' });
    expect(driftInboxFingerprint(a)).toBe(driftInboxFingerprint(b));
  });

  test('driftInboxFingerprint changes when a visible field changes', () => {
    const a = row({ id: 'e1', title: 'A' });
    const b = row({ id: 'e1', title: 'B' });
    expect(driftInboxFingerprint(a)).not.toBe(driftInboxFingerprint(b));
  });

  test('driftIdsToPulse returns new id', () => {
    const prev: DriftInboxItemDto[] = [];
    const next = [row({ id: 'n' })];
    expect(driftIdsToPulse(prev, next)).toEqual(['n']);
  });

  test('driftIdsToPulse returns id when fingerprint changes', () => {
    const prev = [row({ id: 'a', summary: 'old' })];
    const next = [row({ id: 'a', summary: 'new' })];
    expect(driftIdsToPulse(prev, next)).toEqual(['a']);
  });

  test('driftIdsToPulse empty when unchanged', () => {
    const prev = [row({ id: 'a' })];
    const next = [row({ id: 'a' })];
    expect(driftIdsToPulse(prev, next)).toEqual([]);
  });
});
