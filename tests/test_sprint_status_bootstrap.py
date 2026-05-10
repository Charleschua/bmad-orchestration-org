"""BMad sprint-status and planning-artifact bootstrap checks (Story 1.1)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parent.parent
SPRINT_FILE = REPO_ROOT / "_bmad-output" / "implementation-artifacts" / "sprint-status.yaml"
PLANNING = REPO_ROOT / "_bmad-output" / "planning-artifacts"
EPICS_FILE = PLANNING / "epics.md"

REQUIRED_SPRINT_META = (
    "generated",
    "project",
    "project_key",
    "tracking_system",
    "story_location",
    "development_status",
)

EPIC_STATUSES = frozenset({"backlog", "in-progress", "done"})
STORY_STATUSES = frozenset({"backlog", "ready-for-dev", "in-progress", "review", "done"})
RETRO_STATUSES = frozenset({"optional", "done"})

STORY_KEY_RE = re.compile(r"^\d+-\d+-[a-z0-9-]+$")
EPIC_ONLY_RE = re.compile(r"^epic-\d+$")
RETRO_RE = re.compile(r"^epic-\d+-retrospective$")


def _load_sprint_status() -> dict:
    assert SPRINT_FILE.is_file(), f"sprint-status.yaml not found: {SPRINT_FILE}"
    raw = yaml.safe_load(SPRINT_FILE.read_text(encoding="utf-8"))
    assert isinstance(raw, dict), f"sprint-status.yaml did not parse to a mapping: {SPRINT_FILE}"
    return raw


def _load_epics_text() -> str:
    assert EPICS_FILE.is_file(), f"epics.md not found: {EPICS_FILE}"
    return EPICS_FILE.read_text(encoding="utf-8")


def _derive_story_keys(epics_text: str) -> set[str]:
    story_headers = re.findall(
        r"###\s+Story\s+(\d+)\.(\d+)\s*:\s*(.+)$", epics_text, re.MULTILINE
    )
    keys: set[str] = set()
    for epic_num, story_num, title in story_headers:
        slug = re.sub(r"[^a-z0-9]+", "-", title.strip().lower()).strip("-")
        assert slug, f"empty slug derived from story title: {title!r}"
        keys.add(f"{epic_num}-{story_num}-{slug}")
    return keys


def test_sprint_status_schema_and_keys() -> None:
    raw = _load_sprint_status()
    for key in REQUIRED_SPRINT_META:
        assert key in raw and raw[key] is not None, f"missing sprint field: {key}"

    dev = raw["development_status"]
    assert isinstance(dev, dict) and dev, "development_status must be non-empty"
    for k in ("epic-1", "1-1-sprint-tracking-bootstrap", "epic-1-retrospective"):
        assert k in dev, f"missing development_status key: {k}"

    for key, status in dev.items():
        assert isinstance(status, str), f"non-string status for {key}: {status!r}"
        if EPIC_ONLY_RE.match(key):
            assert status in EPIC_STATUSES, f"invalid epic status {key}={status}"
        elif RETRO_RE.match(key):
            assert status in RETRO_STATUSES, f"invalid retro status {key}={status}"
        elif STORY_KEY_RE.match(key):
            assert status in STORY_STATUSES, f"invalid story status {key}={status}"
        else:
            pytest.fail(f"unrecognized key format in development_status: {key!r}")


def test_planning_artifacts_present() -> None:
    assert PLANNING.is_dir(), f"planning-artifacts directory missing: {PLANNING}"
    assert (PLANNING / "prd.md").is_file()
    assert (PLANNING / "architecture.md").is_file()
    assert (PLANNING / "epics.md").is_file()
    ux_files = [f for f in PLANNING.glob("*.md") if "ux" in f.name.lower()]
    assert ux_files, "expected at least one *ux*.md (case-insensitive) under planning-artifacts"


def test_epics_defines_story_matching_sprint_key() -> None:
    text = _load_epics_text()
    assert re.search(r"###\s+Story\s+1\.1\s*:", text), "epics.md must define Story 1.1"
    raw = _load_sprint_status()
    assert "1-1-sprint-tracking-bootstrap" in raw["development_status"]


def test_no_orphan_story_keys_in_sprint_status() -> None:
    """Story-shaped keys in sprint-status should map to a Story line in epics.md."""
    expected_keys = _derive_story_keys(_load_epics_text())
    dev = _load_sprint_status()["development_status"]
    for key in dev:
        if not STORY_KEY_RE.match(key):
            continue
        assert key in expected_keys, f"sprint-status story key not derived from epics: {key}"


def test_all_epics_stories_tracked_in_sprint_status() -> None:
    """Every story in epics.md must have a corresponding entry in sprint-status.yaml."""
    expected_keys = _derive_story_keys(_load_epics_text())
    dev = _load_sprint_status()["development_status"]
    for key in expected_keys:
        assert key in dev, f"epics.md story not tracked in sprint-status: {key}"
