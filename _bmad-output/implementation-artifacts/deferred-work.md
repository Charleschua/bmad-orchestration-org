# Deferred Work

## Deferred from: code review of 1-1-sprint-tracking-bootstrap (2026-05-10)

- `project_key: NOKEY` placeholder accepted with no validation in sprint-status.yaml — pre-existing design decision
- Hardcoded key assertions in `test_sprint_status_schema_and_keys` will silently miss Epic 2+ entries — brittle as project grows
- `SPRINT_FILE` read three times across independent tests with no fixture or mocking support — code quality concern
- Duplicate comment-header block at top of `sprint-status.yaml` will drift from actual field values over time
