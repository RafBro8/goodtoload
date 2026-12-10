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
