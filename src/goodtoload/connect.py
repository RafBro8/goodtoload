"""goodtoload connect: point it at a database, get a report.

The guided way in. It asks only what it can't work out (which database, the
password, which tables), suggests checks from the data the same way the
website does for a file, runs them, opens the report in the browser and
saves the rules, so the same check can run again with goodtoload validate,
by hand or in CI.

The password is asked for hidden and kept in memory only: it is never
written to the rules file, the report or the screen.
"""

from __future__ import annotations

import re
import sys
import webbrowser
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

from goodtoload.databases import (
    DEFAULT_PORTS,
    ENV_PREFIX,
    Connection,
    Database,
    DatabaseError,
    PasswordPrompt,
    ask_password,
    build_url,
    load_from,
    resolve_connection,
    url_without_password,
)
from goodtoload.engine import AuditResult, LoadedDataset, audit_loaded
from goodtoload.infer import apply_declared_keys, suggest_rules
from goodtoload.reporting import write_reports
from goodtoload.rulesfile import dump_rules

#: Problems listed on screen; the report has all of them.
SHOWN_ISSUES = 15

RULES_HEADER = """\
# GoodToLoad rules for a live database, written by goodtoload connect.
# Every check below was suggested from the data: change, delete or add to them.
#
# Run the same check again with:
#   goodtoload validate --config {path}
{password}"""
ASKED = """\
# The password isn't saved here. You'll be asked for it, or add
#   password: env:YOUR_VARIABLE
# under the connection's url to read it from an environment variable (in CI,
# a secret).
"""
FROM_ENV = """\
# Nothing secret is saved here: {what} comes from the {variable}
# environment variable, so set it wherever this check runs (in CI, a secret).
"""


@dataclass
class Console:
    """Where questions and answers go: the terminal, or a test."""

    ask: Callable[[str], str] = input
    ask_secret: PasswordPrompt = ask_password
    say: Callable[[str], None] = print
    interactive: bool = field(default_factory=lambda: sys.stdin.isatty())
    open_page: Callable[[str], object] = webbrowser.open


def run_connect(
    target: str | None = None,
    password_env: str | None = None,
    tables: str | None = None,
    limit: int | None = None,
    rules_path: Path | None = None,
    report_dir: Path = Path("goodtoload-report"),
    open_report: bool = True,
    console: Console | None = None,
) -> AuditResult:
    console = console or Console()
    say = console.say

    if target is None:
        if not console.interactive:
            raise DatabaseError(
                "Say which database to check, for example: "
                "goodtoload connect postgresql://reader@db.example.com/shop"
            )
        target = ask_for_url(console)
    if not target.startswith(ENV_PREFIX) and urlsplit(target).password:
        say(
            "Note: a password typed into a command can end up in your shell history. "
            "Next time leave it out of the URL and you will be asked for it instead."
        )

    name = connection_name(target)
    saved: dict[str, Any] = {
        "url": target if target.startswith(ENV_PREFIX) else url_without_password(target)
    }
    if password_env:
        saved["password"] = f"{ENV_PREFIX}{password_env}"

    if target.startswith(ENV_PREFIX):
        say(f"GoodToLoad: connecting with the URL in {target[len(ENV_PREFIX) :]}")
    else:
        say(f"GoodToLoad: checking the {Connection(name, saved['url'], None, '').described}")
    ask = console.ask_secret if console.interactive else None
    connection = resolve_connection(name, saved if password_env else target, ask)
    database = Database(connection)
    say("Connected.")

    found = database.tables()
    chosen = choose_tables(found, tables, console)
    if not chosen:
        raise DatabaseError(
            f"The {connection.described} has no tables to check. To check tables in "
            "another schema, name them: --tables sales.orders,sales.customers"
        )

    loaded: dict[str, LoadedDataset] = {}
    datasets: dict[str, dict[str, Any]] = {}
    for table in chosen:
        source: dict[str, Any] = {"database": name, "table": table}
        if limit:
            source["limit"] = limit
        dataset = load_from(database, table, source)
        say(f"Read {table}: {len(dataset.rows):,} rows" + cut_note(dataset.read_as))
        loaded[table] = dataset
        datasets[table] = {**source, **suggest_rules(dataset)}
    apply_declared_keys(database.keys, {table: table for table in chosen}, datasets)

    config = {"connections": {name: saved}, "datasets": datasets}
    result = audit_loaded(config, loaded)

    from goodtoload.cli import print_result

    say("")
    print_result(result, max_issues=SHOWN_ISSUES, say=say)

    rules_path = rules_path or free_path(Path(f"{name}-rules.yml"))
    rules_path.write_text(
        dump_rules(config, header=rules_header(rules_path, saved)), encoding="utf-8"
    )
    described = f"Checked {plural(len(chosen), 'table')} in the {connection.described}."
    _, html_path = write_reports(result, report_dir, description=described)

    say("")
    say(f"Checks saved to {rules_path.as_posix()}.")
    if open_report:
        console.open_page(html_path.resolve().as_uri())
        say(f"Report saved to {html_path.as_posix()} and opened in your browser.")
    else:
        say(f"Report saved to {html_path.as_posix()}.")
    say("Run the same check later with:")
    again = f"goodtoload validate --config {rules_path.as_posix()}"
    say(f"  {again} --report-dir {report_dir.as_posix()}")
    return result


def rules_header(path: Path, saved: dict[str, Any]) -> str:
    if saved["url"].startswith(ENV_PREFIX):
        variable, what = saved["url"][len(ENV_PREFIX) :], "the database URL"
    elif "password" in saved:
        variable, what = saved["password"][len(ENV_PREFIX) :], "the password"
    else:
        return RULES_HEADER.format(path=path.as_posix(), password=ASKED)
    return RULES_HEADER.format(
        path=path.as_posix(), password=FROM_ENV.format(what=what, variable=variable)
    )


def ask_for_url(console: Console) -> str:
    """The questions a connection string answers, one at a time."""
    answer = console.ask("Which database? 1 PostgreSQL, 2 MySQL or MariaDB [1]: ").strip()
    kind = "mysql" if answer in ("2", "mysql", "mariadb", "MySQL", "MariaDB") else "postgresql"
    host = console.ask("Host [localhost]: ").strip() or "localhost"
    default_port = DEFAULT_PORTS[kind]
    port_text = console.ask(f"Port [{default_port}]: ").strip()
    port = int(port_text) if port_text.isdigit() else default_port
    database = required_answer(console, "Database name: ")
    user = required_answer(console, "User name: ")
    return build_url(kind, host, None if port == default_port else port, database, user)


def required_answer(console: Console, question: str) -> str:
    for _ in range(3):
        if answer := console.ask(question).strip():
            return answer
    raise DatabaseError(f"No answer to '{question.strip()}', so there is nothing to connect to.")


def choose_tables(found: list[str], wanted: str | None, console: Console) -> list[str]:
    """--tables if given, else ask at a keyboard, else all of them."""
    if wanted:
        return [name.strip() for name in wanted.split(",") if name.strip()]
    if not found:
        return []
    shown = ", ".join(found[:12]) + (f" and {len(found) - 12} more" if len(found) > 12 else "")
    console.say(f"Found {plural(len(found), 'table')}: {shown}.")
    if not console.interactive or len(found) == 1:
        return found
    answer = console.ask("Check which tables? Press Enter for all, or type names with commas: ")
    names = [name.strip() for name in answer.split(",") if name.strip()]
    return names or found


def connection_name(target: str) -> str:
    """A short name for the connection in the rules: the database's own name."""
    if target.startswith(ENV_PREFIX):
        base = target[len(ENV_PREFIX) :].lower().removesuffix("_url").removesuffix("_database")
    else:
        path = urlsplit(target).path.rstrip("/")
        base = unquote(path.rsplit("/", 1)[-1]).rsplit(".", 1)[0]
    return re.sub(r"[^a-z0-9]+", "_", base.lower()).strip("_") or "database"


def cut_note(read_as: str) -> str:
    """'(the first 1,000,000)' when the row limit cut a table short."""
    match = re.search(r"the first ([\d,]+) rows", read_as)
    if not match:
        return ""
    return f" (the first {match.group(1)}; set limit: or where: in the rules to choose)"


def free_path(path: Path) -> Path:
    """path, or path-2, path-3... so an earlier rules file is never overwritten."""
    candidate, number = path, 2
    while candidate.exists():
        candidate = path.with_name(f"{path.stem}-{number}{path.suffix}")
        number += 1
    return candidate


def plural(count: int, word: str) -> str:
    return f"{count:,} {word}" + ("" if count == 1 else "s")
