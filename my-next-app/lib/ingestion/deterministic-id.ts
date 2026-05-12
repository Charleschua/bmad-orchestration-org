import { createHash, randomUUID } from 'node:crypto';

/** 128-bit UUID-like ID derived from namespace + name (deterministic idempotency). */
export function deterministicSignalId(namespace: string, uniqueKey: string): string {
  const hash = createHash('sha256').update(`${namespace}:${uniqueKey}`).digest();
  const buf = Buffer.alloc(16);
  hash.copy(buf, 0, 0, 16);
  buf[6] = (buf[6]! & 0x0f) | 0x80; // version 8 (custom/SHA-256); 0x50 would claim v5 (SHA-1)
  buf[8] = (buf[8]! & 0x3f) | 0x80;
  const h = buf.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function dlqSignalId(): string {
  return randomUUID();
}
