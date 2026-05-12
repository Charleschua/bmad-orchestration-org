# Story 1.1: Sprint tracking bootstrap

Status: done

<!-- Optional: run validate-create-story before dev-story for a quality pass. -->

## Story

As a developer,
I want BMad planning inputs and sprint tracking files aligned in the configured artifact paths,
So that `bmad-create-story` and `bmad-dev-story` can run without missing-input HALTs and sprint keys stay consistent with epics.

## Acceptance Criteria

1. **Given** `_bmad/bmm/config.yaml` defines `planning_artifacts` and `implementation_artifacts`, **when** a teammate lists `_bmad-output/planning-artifacts/`, **then** `prd.md`, `architecture.md`, `epics.md`, and at least one `*ux*.md` file exist (sourced from current `docs/` content where applicable).
2. **Given** `_bmad-output/implementation-artifacts/sprint-status.yaml`, **when** it is parsed as YAML, **then** it includes `generated`, `project`, `project_key`, `tracking_system`, `story_location`, and a non-empty `development_status` map whose keys include `epic-1`, `1-1-sprint-tracking-bootstrap`, and `epic-1-retrospective`, with valid status values per BMad sprint-status rules.
3. **Given** `epics.md` defines Story 1.1, **when** comparing epic-derived story keys to `development_status`, **then** `1-1-sprint-tracking-bootstrap` appears in both places with no orphan keys (no story rows in YAML that are absent from epics).
4. **Given** the repo after changes, **when** the automated sprint bootstrap test is run, **then** it passes (YAML loads; required fields and keys present).

## Tasks / Subtasks

- [x] Task 1 — Planning artifact sync (AC: #1)
  - [x] Confirm or create `prd.md`, `architecture.md`, `epics.md`, and `ux-design-front-end-spec.md` (or equivalent `*ux*.md`) under `_bmad-output/planning-artifacts/` from `docs/` when missing or stale (use same filenames as used in this story baseline).
  - [x] Confirm `docs/index.md` remains the human index under `docs/` (no requirement to duplicate into planning-artifacts unless a downstream skill expects it).
- [x] Task 2 — Sprint file reconciliation (AC: #2, #3)
  - [x] Re-read `_bmad-output/planning-artifacts/epics.md` and ensure `development_status` in `sprint-status.yaml` includes exactly the epic/story/retrospective keys derived from that epic file’s Story 1.1 line (`1-1-sprint-tracking-bootstrap`).
  - [x] Set `epic-1` to `in-progress` if the first story is actively being developed per workflow notes; otherwise leave `backlog` until dev-story starts (dev-story will move statuses).
  - [x] Preserve STATUS DEFINITION comments and top-of-file metadata when editing YAML.
- [x] Task 3 — Automated guard (AC: #4)
  - [x] Add `tests/test_sprint_status_bootstrap.py` at repo root (or under `my-next-app/` only if the repo standard requires — **prefer repo root** `tests/` for BMad artifacts) that loads `sprint-status.yaml` with `yaml.safe_load`, asserts required metadata and the presence of keys `epic-1`, `1-1-sprint-tracking-bootstrap`, `epic-1-retrospective`, and asserts story status is one of the allowed story statuses.
  - [x] Add a minimal way to run the test (e.g. `pytest tests/test_sprint_status_bootstrap.py` or `python3 -m pytest`); document the exact command in Dev Notes if no pytest config exists yet.

## Dev Notes

### Product context (WEVE)

Downstream work implements **WEVE** (Slack–Jira forensic reconciliation). PRD, architecture, UX, and validation docs in `docs/` describe that system. This story only wires **BMad artifact paths** so later stories load context from `_bmad-output/planning-artifacts/` per `bmad-create-story` input table — not building WEVE runtime yet.

### Config paths (authoritative)

- Load `_bmad/bmm/config.yaml`: `planning_artifacts` → `{project-root}/_bmad-output/planning-artifacts`, `implementation_artifacts` → `{project-root}/_bmad-output/implementation-artifacts`.
- Story files and `sprint-status.yaml` live under `implementation_artifacts`.

### Architecture / repo constraints

- No application database or event log in this story; file-system and YAML only.
- Do not move `_bmad/` installer layout; only populate `_bmad-output/**` and optional `tests/` at repo root.
- If adding `pytest` as dev dependency is undesirable, use a **stdlib-only** check script invoked from `tests/` — but PyYAML is already available in this environment (`import yaml` works); prefer a tiny pytest file for clarity.

### Test command

Run from repository root:

```bash
python3 -m pytest tests/test_sprint_status_bootstrap.py -v
```

### References

- [Source: `_bmad/bmm/config.yaml` — planning_artifacts, implementation_artifacts]
- [Source: `.agents/skills/bmad-sprint-planning/sprint-status-template.yaml` — structure]
- [Source: `.agents/skills/bmad-sprint-status/SKILL.md` — required sprint-status fields]
- [Source: `_bmad-output/planning-artifacts/epics.md` — Story 1.1]
- [Source: `docs/prd.md`, `docs/architecture.md`, `docs/front-end-spec.md` — WEVE product baseline]

### Project structure notes

- BMad skills live under `.agents/skills/`; runtime config under `_bmad/`. Keep new test code outside `_bmad-output/` so generated artifacts stay clean (tests at repo root `tests/`).

## Dev Agent Record

### Agent Model Used

Composer (Cursor agent)

### Debug Log References

### Completion Notes List

- Verified `docs/` copies match `_bmad-output/planning-artifacts/` for `prd.md`, `architecture.md`, and UX (`ux-design-front-end-spec.md` vs `docs/front-end-spec.md`).
- Confirmed `docs/index.md` exists.
- Set sprint `1-1-sprint-tracking-bootstrap` to `in-progress` during work, then `review` on completion; `epic-1` remains `in-progress`.
- Added `tests/test_sprint_status_bootstrap.py` (PyYAML): schema, planning file presence, epics/story key alignment, orphan-key guard.
- All four pytest tests pass.

### File List

- `tests/test_sprint_status_bootstrap.py` (new)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (modified)
- `_bmad-output/implementation-artifacts/1-1-sprint-tracking-bootstrap.md` (modified — story metadata only)

### Review Findings

- [x] [Review][Decision] Planning artifacts in `_bmad-output/` are untracked — teammates cloning the repo will lack `prd.md`, `architecture.md`, `epics.md`, `ux-design-front-end-spec.md`; AC #1 requires them to exist for any teammate listing `_bmad-output/planning-artifacts/` — committed `_bmad-output/` to repo
- [x] [Review][Patch] `EPIC_STATUSES` includes `"contexted"` and `STORY_STATUSES` includes `"drafted"` — both absent from spec's canonical status lists (AC #2 / Dev Notes STATUS DEFINITIONS) [`tests/test_sprint_status_bootstrap.py:24-27`]
- [x] [Review][Patch] Keys matching none of `EPIC_ONLY_RE`, `RETRO_RE`, or `STORY_KEY_RE` silently pass the validation loop with no assertion — malformed keys accepted without error [`tests/test_sprint_status_bootstrap.py:48-54`]
- [x] [Review][Patch] `PLANNING.glob("*ux*.md")` is case-sensitive on Linux — UX files with any uppercase characters in the name will not match [`tests/test_sprint_status_bootstrap.py:61`]
- [x] [Review][Patch] No guard against missing files or directories — absent `SPRINT_FILE`, `EPICS_FILE`, or `PLANNING` raises cryptic `FileNotFoundError` instead of a clear assertion failure message [`tests/test_sprint_status_bootstrap.py:36-62`]
- [x] [Review][Patch] Orphan-key check is one-directional only — no test verifies that every story defined in `epics.md` has a corresponding entry in `sprint-status.yaml` [`tests/test_sprint_status_bootstrap.py`]
- [x] [Review][Patch] Slug derivation lacks guards: story title with trailing whitespace produces a trailing-hyphen slug that never matches any sprint key; all-non-alphanumeric title produces an empty slug [`tests/test_sprint_status_bootstrap.py:75-79`]
- [x] [Review][Patch] `sprint-status.yaml` STATUS DEFINITIONS comment block omits the `Story Status` line — schema is underdocumented and will mislead editors (Task 2 / Dev Notes) [`_bmad-output/implementation-artifacts/sprint-status.yaml`]
- [x] [Review][Defer] `project_key: NOKEY` placeholder accepted with no validation [`sprint-status.yaml`] — deferred, pre-existing design decision
- [x] [Review][Defer] Hardcoded key assertions in `test_sprint_status_schema_and_keys` will silently miss Epic 2+ entries [`tests/test_sprint_status_bootstrap.py:43`] — deferred, pre-existing
- [x] [Review][Defer] `SPRINT_FILE` read three times across independent tests — no fixture or mocking support [`tests/test_sprint_status_bootstrap.py`] — deferred, pre-existing
- [x] [Review][Defer] Duplicate comment-header block at top of YAML will drift from actual field values over time [`sprint-status.yaml`] — deferred, pre-existing

## Change Log

| Date | Author | Summary |
|------|--------|---------|
| 2026-05-10 | create-story | Initial story context from epics + planning docs |
| 2026-05-10 | dev-story (Composer) | Implemented bootstrap tasks; sprint `review`; added pytest guard |
