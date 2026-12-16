from __future__ import annotations

import json
from pathlib import Path

from goodtoload.engine import run_audit
from goodtoload.reporting import to_report_dict, write_reports

ROOT = Path(__file__).resolve().parents[1]


def test_report_dict_contains_summary_and_breakdowns() -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    report = to_report_dict(result)

    assert report["status"] == "FAILED"
    assert report["qualityScore"] == 55.0  # 11 of 20 rows clean
    assert report["datasetCount"] == 6
    assert report["rowsChecked"] == 20
    assert report["issueCount"] == 16
    assert report["severityCounts"] == {"CRITICAL": 8, "HIGH": 8}
    assert report["datasetIssueCounts"]["orders"] == 7


def test_write_reports_creates_json_and_html_files(tmp_path: Path) -> None:
    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    json_path, html_path = write_reports(result, tmp_path)

    assert json_path.exists()
    assert html_path.exists()

    report = json.loads(json_path.read_text(encoding="utf-8"))
    html = html_path.read_text(encoding="utf-8")

    assert report["status"] == "FAILED"
    assert report["issueCount"] == 16
    assert "GoodToLoad Quality Auditor" in html
    assert "Rows that passed every check" in html
    assert "CUST-999" in html
    # Problems were found, so the report says who can fix them.
    assert (
        '<a href="https://goodlookingdigital.com/services/data-health-check?from=goodtoload">'
        "goodlookingdigital.com/services/data-health-check</a>"
    ) in html


def test_clean_report_shows_passed_status(tmp_path: Path) -> None:
    result = run_audit(ROOT / "rules" / "ecommerce-clean.yml")

    json_path, html_path = write_reports(result, tmp_path)

    report = json.loads(json_path.read_text(encoding="utf-8"))
    html = html_path.read_text(encoding="utf-8")

    assert report["status"] == "PASSED"
    assert report["qualityScore"] == 100.0
    assert report["issueCount"] == 0
    assert "Audit status: PASSED" in html
    # Nothing to fix, so nothing on offer.
    assert "data-health-check" not in html


def test_html_report_says_which_checks_had_not_run() -> None:
    from goodtoload.reporting import NOT_CHECKED_SLOT, render_html_report

    result = run_audit(ROOT / "rules" / "ecommerce.yml")

    waiting = render_html_report(result, not_checked=["whether every customer_id is different"])
    assert "Not every check has run yet." in waiting
    assert "Still to confirm: whether every customer_id is different." in waiting
    assert NOT_CHECKED_SLOT not in waiting

    # Without a list, the slot is left for the web page to fill.
    assert NOT_CHECKED_SLOT in render_html_report(result)
    assert "Not every check has run yet." not in render_html_report(result)


def test_validate_report_says_what_it_checked(tmp_path: Path) -> None:
    from goodtoload.cli import main

    main(
        [
            "validate",
            "--config",
            str(ROOT / "rules" / "ecommerce.yml"),
            "--report-dir",
            str(tmp_path),
            "--allow-issues",
        ]
    )

    html = (tmp_path / "audit-report.html").read_text(encoding="utf-8")
    assert "Checked 6 datasets, with the rules in ecommerce.yml." in html
    # The stock sentence about ecommerce data is for the website's samples only.
    assert "ecommerce customer, product" not in html


def test_validate_names_the_database_it_checked() -> None:
    from goodtoload.cli import describe_checked

    config = {
        "connections": {"bakery": {"url": "mysql://reader@db.example.com/bakery"}},
        "datasets": {
            "customers": {"database": "bakery", "table": "customers"},
            "orders": {"database": "bakery", "table": "orders"},
        },
    }
    assert describe_checked(config, Path("bakery-rules.yml")) == (
        'Checked 2 tables in the MySQL database "bakery" on db.example.com as reader, '
        "with the rules in bakery-rules.yml."
    )

    # A URL kept in an environment variable is named, not read into the report.
    config["connections"]["bakery"] = "env:BAKERY_DATABASE_URL"
    config["datasets"]["spent"] = {"database": "bakery", "query": "SELECT 1 AS one"}
    config["datasets"]["prices"] = {"source": "data/prices.csv"}
    assert describe_checked(config, Path("rules/bakery.yml")) == (
        "Checked 3 datasets in the database from the BAKERY_DATABASE_URL environment "
        "variable and 1 dataset from files, with the rules in bakery.yml."
    )


def test_report_without_a_description_does_not_claim_ecommerce_data() -> None:
    from goodtoload.reporting import DEFAULT_DESCRIPTION, render_html_report

    html = render_html_report(run_audit(ROOT / "rules" / "ecommerce-clean.yml"))
    assert DEFAULT_DESCRIPTION in html
    assert "ecommerce customer, product" not in html
