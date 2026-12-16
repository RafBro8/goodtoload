from __future__ import annotations

import json
from collections import Counter
from dataclasses import asdict
from datetime import UTC, datetime
from html import escape
from pathlib import Path

from goodtoload.engine import AuditResult, DataIssue


def write_reports(
    result: AuditResult, report_dir: Path, description: str | None = None
) -> tuple[Path, Path]:
    report_dir.mkdir(parents=True, exist_ok=True)

    json_path = report_dir / "audit-report.json"
    html_path = report_dir / "audit-report.html"

    json_path.write_text(
        json.dumps(to_report_dict(result), indent=2),
        encoding="utf-8",
    )
    html = render_html_report(result, description) if description else render_html_report(result)
    html_path.write_text(html, encoding="utf-8")

    return json_path, html_path


def to_report_dict(result: AuditResult) -> dict[str, object]:
    severity_counts = Counter(issue.severity for issue in result.issues)
    dataset_counts = Counter(issue.dataset for issue in result.issues)
    rule_counts = Counter(issue.rule for issue in result.issues)

    return {
        "generatedAt": datetime.now(UTC).isoformat(),
        "status": result.status,
        "qualityScore": result.quality_score,
        "datasetCount": result.dataset_count,
        "rowsChecked": result.rows_checked,
        "issueCount": len(result.issues),
        "severityCounts": dict(sorted(severity_counts.items())),
        "datasetIssueCounts": dict(sorted(dataset_counts.items())),
        "ruleIssueCounts": dict(sorted(rule_counts.items())),
        "issues": [asdict(issue) for issue in result.issues],
    }


#: Where a report with problems points anyone who wants them fixed for them.
#: The tag is the same for everyone: it tells Good Looking Digital the visit
#: came from GoodToLoad, and nothing about the report or its data.
HELP_PAGE = "goodlookingdigital.com/services/data-health-check"
HELP_URL = f"https://{HELP_PAGE}?from=goodtoload"

#: The bundled ecommerce samples only. Every other report says what it
#: really checked, so pass a description; this neutral line is the fallback.
SAMPLE_DESCRIPTION = (
    "Automated validation checked ecommerce customer, product, order, and shipment data "
    "for schema and business-rule issues."
)
DEFAULT_DESCRIPTION = "GoodToLoad checked this data against its rules."


#: Where a report says which checks were still waiting for confirmation. The
#: web page fills it at download time, because only the page knows which
#: questions the visitor has answered "no" to (those are not waiting).
NOT_CHECKED_SLOT = "<!--not-checked-->"


def render_html_report(
    result: AuditResult,
    description: str = DEFAULT_DESCRIPTION,
    not_checked: list[str] | None = None,
) -> str:
    severity_counts = Counter(issue.severity for issue in result.issues)
    dataset_counts = Counter(issue.dataset for issue in result.issues)
    status_class = "failed" if result.failed else "passed"

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>GoodToLoad Quality Audit</title>
  <style>
    :root {{
      color: #14212b;
      background: #f5f7f8;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }}
    body {{ margin: 0; }}
    main {{ max-width: 1160px; margin: 0 auto; padding: 40px 24px; }}
    .eyebrow {{ color: #60717f; font-size: 13px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }}
    h1 {{ margin: 8px 0 12px; font-size: 42px; line-height: 1.05; }}
    p {{ color: #425466; }}
    .hero, .card, table {{ background: #fff; border: 1px solid #d8e2e7; border-radius: 8px; box-shadow: 0 20px 50px rgba(35, 55, 70, .08); }}
    .hero {{ display: grid; grid-template-columns: 1fr 280px; gap: 24px; padding: 28px; margin-bottom: 24px; }}
    .score {{ border-radius: 8px; padding: 24px; color: #fff; background: #14636d; }}
    .score.failed {{ background: #8f1d1d; }}
    .score.passed {{ background: #14733f; }}
    .score strong {{ display: block; font-size: 42px; margin-top: 8px; }}
    .grid {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 24px; }}
    .card {{ padding: 20px; }}
    .card strong {{ display: block; font-size: 28px; margin-top: 8px; }}
    .section {{ margin-top: 28px; }}
    table {{ width: 100%; border-collapse: collapse; overflow: hidden; }}
    th, td {{ border-bottom: 1px solid #e6edf0; padding: 14px; text-align: left; vertical-align: top; }}
    th {{ background: #eef4f6; color: #334b5c; font-size: 13px; text-transform: uppercase; }}
    tr:last-child td {{ border-bottom: none; }}
    .badge {{ border-radius: 999px; display: inline-block; font-size: 12px; font-weight: 800; padding: 5px 9px; }}
    .critical {{ background: #ffe1e1; color: #8f1d1d; }}
    .high {{ background: #fff0d1; color: #8a5200; }}
    .help {{ margin-top: 28px; font-size: 14px; }}
    .pending {{ margin: 16px 0 0; padding: 14px 16px; border-radius: 8px; background: #fff6e0; border: 1px solid #f0d58c; color: #6b4a00; }}
    .pending strong {{ display: block; color: #4d3500; }}
    .help a {{ color: #14636d; font-weight: 700; }}
    @media (max-width: 850px) {{
      .hero, .grid {{ grid-template-columns: 1fr; }}
      h1 {{ font-size: 32px; }}
    }}
  </style>
</head>
<body>
  <main>
    <section class="hero">
      <div>
        <div class="eyebrow">GoodToLoad Quality Auditor</div>
        <h1>Audit status: {escape(result.status)}</h1>
        <p>{escape(description)}</p>
        {render_not_checked(not_checked) if not_checked else NOT_CHECKED_SLOT}
      </div>
      <div class="score {status_class}">
        <span>Rows that passed every check</span>
        <strong>{result.quality_score:.2f}%</strong>
        <span>{len(result.issues)} issue(s) found</span>
      </div>
    </section>

    <section class="grid" aria-label="Audit summary">
      {render_metric_card("Datasets", result.dataset_count)}
      {render_metric_card("Rows Checked", result.rows_checked)}
      {render_metric_card("Critical", severity_counts.get("CRITICAL", 0))}
      {render_metric_card("High", severity_counts.get("HIGH", 0))}
    </section>

    <section class="section">
      <div class="eyebrow">Dataset Breakdown</div>
      <table>
        <thead><tr><th>Dataset</th><th>Issues</th></tr></thead>
        <tbody>
          {render_dataset_rows(dataset_counts)}
        </tbody>
      </table>
    </section>

    <section class="section">
      <div class="eyebrow">Issue Details</div>
      <table>
        <thead>
          <tr><th>Severity</th><th>Dataset</th><th>Row</th><th>Field</th><th>Rule</th><th>Message</th></tr>
        </thead>
        <tbody>
          {render_issue_rows(result.issues)}
        </tbody>
      </table>
    </section>
    {render_help(result)}
  </main>
</body>
</html>
"""


def render_not_checked(not_checked: list[str]) -> str:
    """The note that some checks had not run, so a pass is not the whole story."""
    items = "; ".join(escape(item) for item in not_checked)
    return (
        '<p class="pending"><strong>Not every check has run yet.</strong> '
        f"Still to confirm: {items}. Until these are confirmed, the result above "
        "covers only the checks that ran.</p>"
    )


def render_help(result: AuditResult) -> str:
    """One line at the end of a report with problems: who can fix them."""
    if not result.issues:
        return ""
    return (
        '<p class="help">Want these fixed for you? Good Looking Digital can clean them up '
        f'and hand back files ready to load: <a href="{HELP_URL}">{HELP_PAGE}</a></p>'
    )


def render_metric_card(label: str, value: int) -> str:
    return f"""<article class="card"><span>{escape(label)}</span><strong>{value}</strong></article>"""


def render_dataset_rows(dataset_counts: Counter[str]) -> str:
    if not dataset_counts:
        return '<tr><td colspan="2">No dataset issues found.</td></tr>'

    return "\n".join(
        f"<tr><td>{escape(dataset)}</td><td>{count}</td></tr>"
        for dataset, count in sorted(dataset_counts.items())
    )


def render_issue_rows(issues: list[DataIssue]) -> str:
    if not issues:
        return '<tr><td colspan="6">No issues found.</td></tr>'

    rows = []
    for issue in issues:
        severity_class = issue.severity.lower()
        rows.append(
            "<tr>"
            f'<td><span class="badge {severity_class}">{escape(issue.severity)}</span></td>'
            f"<td>{escape(issue.dataset)}</td>"
            f"<td>{render_row(issue)}</td>"
            f"<td>{escape(issue.field or '')}</td>"
            f"<td>{escape(issue.rule)}</td>"
            f"<td>{escape(issue.message)}</td>"
            "</tr>"
        )

    return "\n".join(rows)


def render_row(issue: DataIssue) -> str:
    """The row number, or for a database row the key that finds it."""
    if issue.row_key:
        return escape(issue.row_key)
    return str(issue.row_number or "")
