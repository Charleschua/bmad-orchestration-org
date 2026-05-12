/**
 * Deterministic byte-level string comparison for use anywhere evaluation ordering or
 * key sorting is required. Uses `>` / `<` operators (Unicode code-unit order) rather
 * than `localeCompare`, which is locale-sensitive and non-deterministic across
 * environments (NFR1 / architecture §14 System Guarantees).
 *
 * Use this instead of `a.localeCompare(b)` or `a.localeCompare(b, locale)` in all
 * evaluation and projection code paths.
 */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
