import { buildEpochId } from '@/lib/evaluation/epoch-types';
import { FIELD_KEYS, type FieldKey } from '@/lib/evaluation/field-key';

export { buildEpochId as formatEpochId };

/**
 * Inverse of {@link buildEpochId}: `${threadId}::${field}::${epochIndex}` with threadId allowing `::`.
 * Parses from the right so threadId may contain `::`.
 */
export function parseEpochId(epochId: string): { threadId: string; field: FieldKey; epochIndex: number } | null {
  const parts = epochId.split('::');
  if (parts.length < 3) {
    return null;
  }
  const epochIndexStr = parts[parts.length - 1]!;
  const fieldStr = parts[parts.length - 2]!;
  const threadId = parts.slice(0, -2).join('::');
  if (threadId.length === 0) {
    return null;
  }
  if (!(FIELD_KEYS as readonly string[]).includes(fieldStr)) {
    return null;
  }
  const epochIndex = Number.parseInt(epochIndexStr, 10);
  if (!Number.isFinite(epochIndex) || epochIndex < 0 || String(epochIndex) !== epochIndexStr) {
    return null;
  }
  return { threadId, field: fieldStr as FieldKey, epochIndex };
}

export function isWellFormedEpochId(epochId: string): boolean {
  const p = parseEpochId(epochId);
  if (p === null) {
    return false;
  }
  return buildEpochId(p.threadId, p.field, p.epochIndex) === epochId;
}
