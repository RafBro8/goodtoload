from __future__ import annotations

import argparse
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

from goodtoload.databases import ENV_PREFIX, Connection, DatabaseError
from goodtoload.engine import AuditResult, config_base_dir, load_config, run_config
from goodtoload.loaders import UnsupportedFileError
from goodtoload.reporting import write_reports
from goodtoload.rulesfile import RulesError, check_rules

#: Exit code when the check couldn't run at all (bad rules, unreachable
#: database), as distinct from 1, "it ran and found problems".
COULD_NOT_RUN = 2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="goodtoload",
        description="Check data files and databases against data quality rules.",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)

    validate_parser = subparsers.add_parser("validate", help="Run a rules file's checks.")
    validate_parser.add_argument(
        "--config",
        required=True,
        type=Path,
        help="Path to a GoodToLoad YAML rules file.",
    )
    validate_parser.add_argument(
        "--report-dir",
        type=Path,
        help="Optional directory where JSON and HTML reports should be written.",
    )
    validate_parser.add_argument(
        "--fail-under",
        type=float,
        help="Fail when the audit quality score is lower than this percentage.",
    )
    validate_parser.add_argument(
        "--allow-issues",
        action="store_true",
        help="Return success even when issues are found. Useful for demo report generation.",
    )

    connect_parser = subparsers.add_parser(
        "connect",
        help="Check a PostgreSQL or MySQL database, step by step.",
        description=(
            "Connect to a database, suggest checks from its data, run them, open the "
            "report and save the checks as a rules file for goodtoload validate."
        ),
    )
    connect_parser.add_argument(
        "url",
        nargs="?",
        help=(
            "The database, e.g. postgresql://reader@db.example.com/shop, or "
            "env:VARIABLE_NAME to read the URL from an environment variable. "
            "Leave it out to be asked."
        ),
    )
    connect_parser.add_argument(
        "--password-env",
        metavar="VARIABLE",
        help="Read the password from this environment variable instead of asking.",
    )
    connect_parser.add_argument(
        "--tables", help="Tables to check, separated by commas. All of them if left out."
    )
    connect_parser.add_argument(
        "--limit",
        type=int,
        help="Read at most this many rows of each table (default 1,000,000).",
    )
    connect_parser.add_argument(
        "--rules",
        type=Path,
        help="Where to save the checks (default: <database>-rules.yml).",
    )
    connect_parser.add_argument(
        "--report-dir",
        type=Path,
        default=Path("goodtoload-report"),
        help="Where to write the report (default: goodtoload-report).",
    )
    connect_parser.add_argument(
        "--no-open", action="store_true", help="Do not open the report in the browser."
    )

    args = parser.parse_args(argv)

    try:
        if args.command == "validate":
            return validate(args)
        if args.command == "connect":
            from goodtoload.connect import run_connect

            # Same exit codes as validate: a report that says FAILED must not
            # look like success to a script or a pipeline.
            result = run_connect(
                target=args.url,
                password_env=args.password_env,
                tables=args.tables,
                limit=args.limit,
                rules_path=args.rules,
                report_dir=args.report_dir,
                open_report=not args.no_open,
            )
            return exit_code_for(result)
    except RulesError as error:
        for problem in error.problems:
            print(f"- {problem}", file=sys.stderr)
        return COULD_NOT_RUN
    except (DatabaseError, UnsupportedFileError, OSError) as error:
        print(f"GoodToLoad could not run: {error}", file=sys.stderr)
        return COULD_NOT_RUN
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.", file=sys.stderr)
        return 130

    parser.error(f"Unknown command: {args.command}")
    return COULD_NOT_RUN


def validate(args: argparse.Namespace) -> int:
    config = load_config(args.config)
    if problems := check_rules(config):
        print(f"The rules in {args.config} cannot run yet:", file=sys.stderr)
        raise RulesError(problems)
    result = run_config(config, config_base_dir(args.config))
    print_result(result)
    if args.report_dir:
        json_path, html_path = write_reports(
            result, args.report_dir, description=describe_checked(config, args.config)
        )
        print()
        print(f"JSON report: {json_path}")
        print(f"HTML report: {html_path}")
    return exit_code_for(result, fail_under=args.fail_under, allow_issues=args.allow_issues)


def describe_checked(config: dict[str, Any], rules_path: Path) -> str:
    """What a validate report says it checked, from the rules file: 'Checked 3
    tables in the MySQL database "bakery" on db.example.com as reader, with the
    rules in bakery-rules.yml.' Never a password: only the host and user name."""
    datasets = config.get("datasets") or {}
    connections = config.get("connections") or {}
    by_database: dict[str, list[dict[str, Any]]] = {}
    from_files = 0
    for dataset in datasets.values():
        if dataset.get("database"):
            by_database.setdefault(dataset["database"], []).append(dataset)
        else:
            from_files += 1

    parts = []
    for name, tables in by_database.items():
        word = "table" if all(t.get("table") for t in tables) else "dataset"
        value = connections.get(name)
        url = value.get("url", "") if isinstance(value, dict) else str(value or "")
        if url.startswith(ENV_PREFIX):
            where = f"the database from the {url[len(ENV_PREFIX) :]} environment variable"
        else:
            where = f"the {Connection(name, url, None, '').described}"
        parts.append(f"{plural(len(tables), word)} in {where}")
    if from_files:
        parts.append(plural(from_files, "dataset") + (" from files" if by_database else ""))
    if not parts:
        return f"Checked the rules in {rules_path.name}."
    return f"Checked {' and '.join(parts)}, with the rules in {rules_path.name}."


def plural(count: int, word: str) -> str:
    return f"{count:,} {word}" + ("" if count == 1 else "s")


def print_result(
    result: AuditResult,
    max_issues: int | None = None,
    say: Callable[[str], None] = print,
) -> None:
    status = "FAILED" if result.failed else "PASSED"

    say("GoodToLoad Quality Audit")
    say(f"Status: {status}")
    say(f"Datasets checked: {result.dataset_count}")
    say(f"Rows checked: {result.rows_checked}")
    say(f"Issues found: {len(result.issues)}")
    say(f"Quality score: {result.quality_score:.2f}%")

    if result.issues:
        say("")
        say("Issues:")
        shown = result.issues if max_issues is None else result.issues[:max_issues]
        for issue in shown:
            location = f"{issue.dataset}"
            if issue.row_key:
                location += f" {issue.row_key}"
            elif issue.row_number is not None:
                location += f" row {issue.row_number}"
            if issue.field:
                location += f" field '{issue.field}'"

            say(f"- [{issue.severity}] {location}: {issue.message}")
        if len(shown) < len(result.issues):
            say(f"...and {len(result.issues) - len(shown):,} more in the report.")


def exit_code_for(
    result: AuditResult,
    fail_under: float | None = None,
    allow_issues: bool = False,
) -> int:
    if fail_under is not None:
        return 1 if result.quality_score < fail_under else 0

    if result.failed and not allow_issues:
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
