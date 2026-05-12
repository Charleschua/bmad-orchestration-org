import {
  buildIntegrityTechnicalDetails,
  INTEGRITY_PRIMARY_FAILED,
  type ThreadIntegrityRow,
} from '@/lib/drift/integrity-messaging';

describe('integrity-messaging', () => {
  test('primary failure copy is empathetic and avoids Merkle/hash jargon', () => {
    expect(INTEGRITY_PRIMARY_FAILED.length).toBeGreaterThan(10);
    expect(INTEGRITY_PRIMARY_FAILED.toLowerCase()).not.toContain('merkle');
    expect(INTEGRITY_PRIMARY_FAILED.toLowerCase()).not.toContain('hash');
  });

  test('buildIntegrityTechnicalDetails empty when all threads ok', () => {
    const threads: ThreadIntegrityRow[] = [{ threadId: 't1', ok: true }];
    expect(buildIntegrityTechnicalDetails(threads)).toBe('');
  });

  test('buildIntegrityTechnicalDetails lists bad threads with ingest_seq wording', () => {
    const threads: ThreadIntegrityRow[] = [
      { threadId: 't1', ok: true },
      { threadId: 't-bad', ok: false, firstBadIngestSeq: '42' },
    ];
    const text = buildIntegrityTechnicalDetails(threads);
    expect(text).toContain('thread_id=t-bad');
    expect(text).toContain('first_bad_ingest_seq=42');
    expect(text.toLowerCase()).not.toContain('merkle');
  });

  test('buildIntegrityTechnicalDetails uses unknown seq when missing', () => {
    const threads: ThreadIntegrityRow[] = [{ threadId: 'x', ok: false }];
    expect(buildIntegrityTechnicalDetails(threads)).toContain('first_bad_ingest_seq=unknown');
  });
});
