# Deferred Work

## Deferred from: code review of 5-3-calm-realtime-updates-and-integrity-messaging (2026-05-11)

- **No `EventSource.onerror` handler in `DriftInboxLive`** — browser reconnects silently; UI appears live when connection may have failed; add handler to show connection-lost state when SSE drops
- **`parsePositiveInt` duplicated across `stream/route.ts` and `integrity/summary/route.ts`** — extract to shared utility in a future housekeeping pass
- **`EventLogRepository` instantiated on every SSE tick (every 4s)** — pre-existing instantiation pattern; evaluate DB connection pressure at scale; same pattern noted in prior stories
- **`loadIntegritySummaryForInboxScan` verifies threads serially** — O(N) DB round-trips over up to `DEFAULT_THREAD_LIMIT` threads; replace with bounded `Promise.all` when thread counts grow
- **No authentication/authorization on SSE and integrity API endpoints** — `GET /api/drifts/inbox/stream` and `GET /api/integrity/summary` are unauthenticated; add auth middleware before public deployment
- **Integrity banner seeded from SSR never refreshes client-side** — by design per story scope (load-time check only); revisit if real-time integrity monitoring is required
- **No SSE connection TTL or max-duration watchdog** — long-lived connections hold server-side intervals and DB handles open indefinitely; add a recycling mechanism at scale
- **Two `EventLogRepository` instances in `page.tsx` for sequential SSR calls** — minor; share a single instance across inbox and integrity loads
- **`INTEGRITY_PRIMARY_FAILED.length > 10` test assertion vacuous** — passes for any string; the negative checks (no `merkle`, no `hash`) carry the real value; add positive pattern assertion when copy is finalized
- **Duplicate `id` values in drift arrays not guarded in `driftIdsToPulse`** — `prev` Map last-write-wins for duplicates; `next` duplicates cause double pulse; upstream projection should guarantee unique IDs; add defensive check or document assumption



## Deferred from: code review of 5-2-narrative-drift-detail-and-evidence-disclosure (2026-05-11)

- **`DriftDetailPayload` redundates `field` and `internalStatus` from `row.*`** — design choice; values can silently diverge if row is patched or serialised separately from top-level fields; revisit if DTO is used outside the detail view
- **Narrative copy hardcoded inline in `buildNarrativeSections`** — product name "WEVE", column headings, and copy fragments embedded in a logic function; invisible to future localisation or copy-review passes; extract to a content map when i18n/copy ownership becomes a concern
- **`new EventLogRepository()` without injection in `loadDriftDetail`** — same pre-existing pattern noted in Stories 4.1, 2.3, and 2.2 defer entries; no DI/testability without live DB
- **Forensic mode accessible to any unauthenticated user via `?forensic=1`** — exposes epochId, ruleVersion, per-message confidence scores; spec notes "optional future `read` auth out of scope"; add at least a server-side feature flag before public deployment
- **`formatEpochId` alias for `buildEpochId` creates dual names for same function** — both `@/lib/evaluation/epoch-types.buildEpochId` and `@/lib/drift/epoch-id.formatEpochId` resolve to the same function; clarify canonical import path in a later housekeeping pass

## Deferred from: code review of 5-1-drift-inbox-and-card-layout (2026-05-11)

- **N+1 query pattern in `loadActiveDriftInboxItems`** — 50 sequential `readByThread` DB calls on every inbox page load; MVP scope for bounded scan; refactor with batched `IN (...)` query when thread counts grow
- **No cap on total inbox items emitted** — `threadLimit` caps threads scanned but not epochs returned; a thread with many open epochs floods the payload; add `maxItems` guard in a later story
- **Silent defaults in `statusToDriftLabel` / `suggestedActionForDrift`** — unrecognised `EpochStatus` variants silently fall back to `'Detected'`/`'Review update'`; no TypeScript exhaustiveness enforcement; pre-existing pattern across the evaluation module
- **`EventLogRepository` implicit Prisma singleton, no DI** — `new EventLogRepository()` in `route.ts` and `page.tsx` relies on global Prisma instance; pre-existing pattern (also noted in 4.1 and 2.3 defer entries)


## Deferred from: code review of 4-1-override-events-api-and-command-handling (2026-05-11)

- **`KNOWN_EVENT_TYPES` Set duplicates `EventType` union with no compile-time enforcement** — new `Manual_*` types added to both, but the two will silently drift; derive the set from the union or add a lint-time check
- **`readByThread` sorts by `event_timestamp`; `readByThreadBySeq` by `ingest_seq`** — backdated operator events evaluated in a different order than the log order; pre-existing
- **Advisory lock uses 32-bit `hashtext()` hash** — collision risk documented as MVP; no remediation SLA; see also Story 3.1 defer entry
- **`new EventLogRepository()` instantiated directly per HTTP call** — no DI; unit tests rely on Jest module-level mock; pre-existing pattern (also noted in 2.3 defer)
- **`IMPERATIVE_PATTERN` includes `"set"`** — inflates confidence for unrelated messages; pre-existing scoring rule
- **`append()` advisory lock and prev-hash lookup use pre-normalization `event.threadId`** — INSERT uses `normalizedEvent`; latent correctness bug if `threadId` normalization is added later
- **`signalId` retry-reuse client obligation not documented externally** — spec requires documentation; no API-level docs or `.env.local.example` note covers this contract
- **Merkle chain falls back to `GENESIS_HASH` on any `NULL`-hash row mid-chain** — partial-chain states from prior bugs could corrupt chain from that point; pre-existing integrity gap

## Deferred from: code review of 3-4-replay-engine-parity-with-live-evaluation (2026-05-11)

- **`liveEarly` assertion in Test 3 is cardinality-only** — `liveEarly.intentByThreadId` and `.epochs` not asserted at the intermediate watermark checkpoint; full snapshot comparison would give stronger AC1 coverage
- **`slack()` test factory omits required `jiraId` arg** — works at runtime via `...partial` spread override but TypeScript strict mode would flag the missing parameter; fix factory signature to make `jiraId` optional or pass it explicitly
- **Test 2 has no live-mode foil** — `replay ignores watermark` test does not prove the injected watermark would have filtered events in live mode; covered implicitly by Test 3 but not isolated
- **`watermarkMs ≤ 0` not validated** — zero makes `cutoff === asOfTimestampMs` (no filtering); negative inverts the cutoff direction; no guard or documented contract in `applyIngestionWatermark`
- **Silent watermark drop for replay with no diagnostic** — callers passing `evaluationMode: 'replay'` with a watermark get no warning it is ignored; consider a dev-mode assertion or JSDoc warning
- **Watermark `<=` boundary is inclusive** — events at exactly `cutoff` are admitted; document intent or switch to `<` if strict-before semantics are required

## Deferred from: code review of 3-3-drift-epoch-lifecycle-and-state-projection (2026-05-11)

- **O(n²/n³) prefix-scan in `projectOneThread`** — `sorted.slice(0, i+1)` + full `reduceFieldIntentVector` / `latestJiraFieldSnapshot` re-run per event; correctness preserved but degrades quadratically; refactor to incremental fold when thread event counts grow
- **`readOverrideTargetField` hardcodes field key literals** — `'status' | 'assignee' | 'due_date'` checked with `===` against `Record<string, unknown>`; will silently diverge if `FIELD_KEYS` is extended; replace with `FIELD_KEYS.includes()` check
- **`lastFieldActivityMs` not refreshed on `BecameActionable` transition** — epoch can be archived by the very next event's `tryInactivity` immediately after transitioning to Actionable; update `lastFieldActivityMs` on status promotion or document boundary explicitly
- **`inactivityMs: 0` bypasses `??` default** — falsy 0 passes through `args.inactivityMs ?? DEFAULT_INACTIVITY_MS`, archiving every epoch on the next event; add `> 0` validation or treat 0 as "no archiving"
- **Epoch archive-then-reopen same tick** — `tryInactivity` at time T archives; frontier immediately reopens at T; two epochs share `openedAtMs` producing overlapping time ranges in downstream range queries

## Deferred from: code review of 3-2-confidence-feature-engine (2026-05-11)

- `SPECULATIVE_DELTA` exported as negative constant (`-0.3`) — callers doing `score -= delta` would double-negate; no current callers broken but naming is a latent trap
- `readSlackText` returns `''` when `payload.text` absent — no fallback for Slack Block Kit or rich-text payloads; revisit when ingest layer supports block kit
- `Math.round(clamped × 1_000_000)` rounding does not fully eliminate IEEE 754 drift for all signal combinations — test uses `toBeCloseTo` for known case
- Regex patterns use `\b` without `u` flag — ASCII-only for now; add `u` flag if any non-ASCII patterns are introduced
- Redundant `eventType` guard inside `hasStructuredThreadReply` — style issue; extract to a standalone function if reused outside `scoreSlackEvent`

## Deferred from: code review of 2-4-idempotency-dlq-and-partition-integrity-hooks (2026-05-10)

- `QuarantineEvent` appears in `EventType` but not in `repository.ts` `KNOWN_EVENT_TYPES` — warn-only path; consolidate event-type registry in a later refactor

## Deferred from: code review of 2-3-quarantine-partition-and-anchor-link-flow (2026-05-10)

- UUID regex duplicated verbatim in `repository.ts` and `anchor-link.ts` — extract to shared utility; future fixes will miss one copy
- `as unknown as EventLogRow` double-cast defeats Prisma type safety — refactor when typed raw queries are adopted
- `filterEvaluableEvents` re-implements `slackNeedsQuarantineRelease` preconditions before calling it — simplify when eligibility logic stabilises
- `compareEventsForEvaluationOrder` exported and tested but never invoked in production — wire up or remove
- `rawEvent: event` stored unredacted in every SlackSignalEvent payload — data retention risk; established design from Story 2.2
- `eventTimestamp: new Date()` in `ingestAnchorLinkFromHttp` not injectable — blocks backfill and clock-controlled tests
- `new EventLogRepository()` instantiated per HTTP request with no documented intent

## Deferred from: code review of 2-2-slack-and-jira-webhook-ingestion-and-normalization (2026-05-10)

- Raw `rawEvent` / `rawIssue` stored verbatim in every normal event — no size cap; rich Slack block kit or many Jira custom fields will cause row bloat over time; revisit when storage budget is defined
- `ingestSlackInvalidJson` and `ingestJiraInvalidJson` are exact duplicates — differ only by vendor string; unify as `ingestInvalidJson(vendor, rawBody)` in a future cleanup pass
- `--runInBand` applied globally, serializing unit tests alongside integration tests — no `test:unit` script for fast-only runs; address when CI time becomes a concern

## Deferred from: code review of 2-1-canonical-event-schema-and-postgresql-append-only-log (2026-05-10)

- No connection pool limits or timeouts on the Prisma/pg adapter — pre-existing design choice
- `readByThread` has no pagination or limit — unbounded memory for large threads; address in later story when query patterns are known
- `event_type` TEXT with no DB CHECK constraint — spec explicitly says no DB enum; runtime validation belongs in ingestion layer (Story 2.2)
- Mixed `$queryRaw` + Prisma ORM model access in same repository — intentional per story spec design; refactor if it causes issues
- `append()` null return ambiguous between "duplicate" and "write failure" — acceptable per spec's idempotent no-op contract
- Docker-compose hardcodes plaintext credentials — intentional for local dev convenience; address before staging deployment



## Deferred from: code review of 3-1-deterministic-field-level-intent-reducer (2026-05-11)

- `due_date` accepts arbitrary non-date strings in `jira-field-extract.ts` — `d.slice(0, 10)` applied without ISO-8601 validation; values like `"TBD"` pass through silently; revisit when downstream consumers enforce schema
- `hashtext()` 32-bit collision risk in `repository.ts` — `pg_advisory_xact_lock(hashtext(threadId)::bigint)` maps threads to 2³² buckets; birthday-paradox threshold (~65k concurrent threads) undocumented; add explicit comment with threshold or migrate to `pg_advisory_xact_lock_shared` with a hash-extension when thread counts scale

## Deferred from: code review of 1-1-sprint-tracking-bootstrap (2026-05-10)

- `project_key: NOKEY` placeholder accepted with no validation in sprint-status.yaml — pre-existing design decision
- Hardcoded key assertions in `test_sprint_status_schema_and_keys` will silently miss Epic 2+ entries — brittle as project grows
- `SPRINT_FILE` read three times across independent tests with no fixture or mocking support — code quality concern
- Duplicate comment-header block at top of `sprint-status.yaml` will drift from actual field values over time
