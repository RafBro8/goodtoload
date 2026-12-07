from __future__ import annotations

from pathlib import Path

from goodtoload.engine import run_audit

ROOT = Path(__file__).resolve().parents[1]


def test_sample_ecommerce_audit_finds_expected_quality_issues() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    assert result.failed
    assert result.dataset_count == 6
    assert result.rows_checked == 20
    assert len(result.issues) == 16


def test_clean_ecommerce_audit_passes_without_quality_issues() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce-clean.yml")

    assert not result.failed
    assert result.status == "PASSED"
    assert result.dataset_count == 6
    assert result.rows_checked == 14
    assert result.quality_score == 100.0
    assert result.issues == []


def test_sample_ecommerce_audit_flags_duplicate_customer_id() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    assert any(
        issue.dataset == "customers"
        and issue.rule == "primary_key_unique"
        and issue.actual_value == "CUST-003"
        for issue in result.issues
    )


def test_sample_ecommerce_audit_flags_broken_order_customer_relationship() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    assert any(
        issue.dataset == "orders"
        and issue.rule == "relationship_exists"
        and issue.actual_value == "CUST-999"
        for issue in result.issues
    )


def test_sample_ecommerce_audit_flags_negative_values() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    assert any(
        issue.dataset == "products"
        and issue.rule == "min_value"
        and issue.actual_value == "-12.50"
        for issue in result.issues
    )


def test_sample_ecommerce_audit_flags_order_total_reconciliation() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    assert any(
        issue.dataset == "orders"
        and issue.rule == "order_total_matches_items"
        and issue.actual_value == "-5.00"
        for issue in result.issues
    )


def test_sample_ecommerce_audit_flags_paid_order_without_captured_payment() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    assert any(
        issue.dataset == "orders"
        and issue.rule == "paid_orders_have_captured_payment"
        and issue.actual_value == "ORD-1002"
        for issue in result.issues
    )
    assert any(
        issue.dataset == "orders"
        and issue.rule == "min_value"
        and issue.actual_value == "-5.00"
        for issue in result.issues
    )


def test_quality_score_counts_rows_not_problems() -> None:
    from goodtoload.engine import AuditResult, DataIssue

    result = AuditResult(
        dataset_count=1,
        rows_checked=10,
        issues=[
            # three problems on one row cost one row
            DataIssue(dataset="orders", rule="a", message="", row_number=2),
            DataIssue(dataset="orders", rule="b", message="", row_number=2),
            DataIssue(dataset="orders", rule="c", message="", row_number=2),
            DataIssue(dataset="orders", rule="d", message="", row_number=5),
            # a problem with the whole file counts as one
            DataIssue(dataset="orders", rule="required_column", message=""),
        ],
    )

    assert result.quality_score == 70.0


def test_the_messy_sample_scores_its_share_of_clean_rows() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    # 16 problems on 9 of the 20 rows: 11 rows are clean.
    assert result.quality_score == 55.0
