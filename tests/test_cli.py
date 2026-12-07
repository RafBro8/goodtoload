from __future__ import annotations

from goodtoload.cli import exit_code_for
from goodtoload.engine import AuditResult, DataIssue


def test_exit_code_fails_when_issues_exist_by_default() -> None:
    result = AuditResult(
        dataset_count=1,
        rows_checked=10,
        issues=[
            DataIssue(
                dataset="orders",
                rule="required_value",
                message="order_id is required",
            )
        ],
    )

    assert exit_code_for(result) == 1


def test_exit_code_allows_demo_issues_when_requested() -> None:
    result = AuditResult(
        dataset_count=1,
        rows_checked=10,
        issues=[
            DataIssue(
                dataset="orders",
                rule="required_value",
                message="order_id is required",
            )
        ],
    )

    assert exit_code_for(result, allow_issues=True) == 0


def test_exit_code_fails_when_quality_score_is_below_threshold() -> None:
    result = AuditResult(
        dataset_count=1,
        rows_checked=10,
        issues=[
            DataIssue(dataset="orders", rule="one", message="first issue"),
            DataIssue(dataset="orders", rule="two", message="second issue"),
        ],
    )

    assert result.quality_score == 80.0
    assert exit_code_for(result, fail_under=90, allow_issues=True) == 1


def test_exit_code_passes_when_quality_score_meets_threshold() -> None:
    result = AuditResult(
        dataset_count=1,
        rows_checked=10,
        issues=[
            DataIssue(dataset="orders", rule="one", message="first issue"),
            DataIssue(dataset="orders", rule="two", message="second issue"),
        ],
    )

    assert result.quality_score == 80.0
    assert exit_code_for(result, fail_under=75, allow_issues=True) == 0


def test_exit_code_threshold_mode_uses_score_even_when_issues_exist() -> None:
    result = AuditResult(
        dataset_count=1,
        rows_checked=10,
        issues=[
            DataIssue(dataset="orders", rule="one", message="first issue"),
            DataIssue(dataset="orders", rule="two", message="second issue"),
        ],
    )

    assert result.quality_score == 80.0
    assert exit_code_for(result, fail_under=75) == 0
