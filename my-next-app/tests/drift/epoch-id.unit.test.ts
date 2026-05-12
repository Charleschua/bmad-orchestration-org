import { buildEpochId } from '@/lib/evaluation/epoch-types';
import { formatEpochId, isWellFormedEpochId, parseEpochId } from '@/lib/drift/epoch-id';

describe('epoch-id', () => {
  it('round-trips buildEpochId via parseEpochId and formatEpochId', () => {
    const threadId = 'thread:e1';
    const epochId = buildEpochId(threadId, 'status', 0);
    expect(parseEpochId(epochId)).toEqual({ threadId, field: 'status', epochIndex: 0 });
    expect(formatEpochId(threadId, 'status', 0)).toBe(epochId);
    expect(isWellFormedEpochId(epochId)).toBe(true);
  });

  it('parses thread ids containing :: from the right', () => {
    const threadId = 'a::b';
    const epochId = buildEpochId(threadId, 'assignee', 2);
    expect(parseEpochId(epochId)).toEqual({ threadId, field: 'assignee', epochIndex: 2 });
    expect(isWellFormedEpochId(epochId)).toBe(true);
  });

  it('rejects invalid field key', () => {
    expect(parseEpochId('t::notafield::0')).toBe(null);
  });

  it('rejects leading-zero epoch index string', () => {
    expect(parseEpochId('t::status::01')).toBe(null);
  });

  it('rejects too few segments', () => {
    expect(parseEpochId('only::two')).toBe(null);
  });
});
