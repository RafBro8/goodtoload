"""Rules that a person wrote, checked before anything runs.

The engine trusts its rules: a misspelt key is silently ignored, a missing
one is a KeyError halfway through an audit. That is fine for a rules file
kept under version control and tested in CI, and not fine for one somebody
has just edited in a browser. check_rules finds those mistakes first and
says what is wrong in words, so the person can fix the rule instead of
reading a traceback.
"""

from __future__ import annotations

from typing import Any

import yaml

from goodtoload.databases import connection_problems, query_problem
from goodtoload.engine import DATE_FORMAT_LABELS, parse_calculation

FIELD_KEYS = {
    "required",
    "type",
    "format",
    "min",
    "not_future",
    "allowed_values",
    "trim",
    "consistent_case",
}
DATASET_KEYS = {
    "source",
    "sheet",
    "table",
    "database",
    "query",
    "where",
    "limit",
    "primary_key",
    "unique_rows",
    "required_columns",
    "fields",
    "relationships",
    "row_rules",
}
TYPES = ("decimal", "date", "email")
SUPPORTED_EXPRESSIONS = ("quantity * unit_price",)


class RulesError(ValueError):
    """Rules that can't be run, with every reason why."""

    def __init__(self, problems: list[str]) -> None:
        super().__init__("; ".join(problems))
        self.problems = problems


def parse_rules(text: str) -> dict[str, Any]:
    """YAML (or JSON, which is YAML too) into a rules dict, or a RulesError."""
    try:
        config = yaml.safe_load(text)
    except yaml.YAMLError as error:
        mark = getattr(error, "problem_mark", None)
        where = f" on line {mark.line + 1}" if mark else ""
        raise RulesError([f"The rules could not be read{where}. Check the indentation."]) from error
    if not isinstance(config, dict):
        raise RulesError(["Rules must start with 'datasets:'."])
    return config


FILE_HEADER = (
    "# GoodToLoad rules. Keep this file next to the data it checks, or drop it\n"
    "# in with the data on the website, and the same checks run again.\n"
)


def dump_rules(config: dict[str, Any], header: str = FILE_HEADER) -> str:
    """A rules dict as the YAML a person would write, keys in a sensible order."""
    return header + yaml.safe_dump(config, sort_keys=False, allow_unicode=True, width=100)


def check_rules(
    config: dict[str, Any],
    columns: dict[str, list[str]] | None = None,
) -> list[str]:
    """Every problem with a rules dict, in plain words. Empty means runnable.

    columns, when given, maps each dataset to the columns its file really
    has, so a rule about a column that isn't there is caught rather than
    reported as that column being empty on every row.
    """
    datasets = config.get("datasets")
    if not isinstance(datasets, dict) or not datasets:
        return ["Rules must list at least one file under 'datasets:'."]

    problems: list[str] = []
    for unknown in sorted(set(config) - {"datasets", "reconciliation_rules", "connections"}):
        problems.append(f"'{unknown}' is not something rules can contain.")

    connections = config.get("connections") or {}
    if not isinstance(connections, dict):
        problems.append("connections should list each database by name, with its URL.")
        connections = {}
    for name, value in connections.items():
        problems.extend(connection_problems(str(name), value))

    for name, dataset in datasets.items():
        if not isinstance(dataset, dict):
            problems.append(f"'{name}' needs its settings indented underneath it.")
            continue
        known = (columns or {}).get(name)
        problems.extend(check_dataset(name, dataset, known, datasets, columns))
        problems.extend(check_database_dataset(name, dataset, connections))

    problems.extend(check_reconciliation(config.get("reconciliation_rules", []), datasets))
    return problems


def check_dataset(
    name: str,
    dataset: dict[str, Any],
    known: list[str] | None,
    datasets: dict[str, Any],
    columns: dict[str, list[str]] | None,
) -> list[str]:
    problems: list[str] = []

    def column_exists(column: object, what: str) -> None:
        if known is not None and column not in known:
            problems.append(f"{name}: {what} '{column}' is not a column in this file.")

    if not dataset.get("source") and not dataset.get("database"):
        problems.append(f"{name}: needs a 'source', the file it checks.")
    for unknown in sorted(set(dataset) - DATASET_KEYS):
        problems.append(f"{name}: '{unknown}' is not a setting GoodToLoad knows.")

    if dataset.get("primary_key"):
        column_exists(dataset["primary_key"], "the ID column")
    for column in dataset.get("required_columns") or []:
        column_exists(column, "the required column")

    fields = dataset.get("fields") or {}
    if not isinstance(fields, dict):
        return [*problems, f"{name}: 'fields' should list columns, each with its checks."]
    for field, rules in fields.items():
        column_exists(field, "the column")
        problems.extend(check_field(f"{name}.{field}", rules or {}))

    for relationship in dataset.get("relationships") or []:
        reference = (relationship or {}).get("references") or {}
        target = reference.get("dataset")
        if "field" not in (relationship or {}) or not target or "field" not in reference:
            problems.append(
                f"{name}: each relationship needs a field and references: dataset, field."
            )
        elif target not in datasets:
            problems.append(
                f"{name}: a relationship points at '{target}', which is not in the rules."
            )
        else:
            column_exists(relationship["field"], "the relationship column")
            target_columns = (columns or {}).get(target)
            if target_columns is not None and reference["field"] not in target_columns:
                problems.append(
                    f"{name}: a relationship points at {target}.{reference['field']}, "
                    f"which is not a column in {target}."
                )

    # Columns this dataset is known to have: the file's own, or, when the
    # file isn't open (the command line checks rules before reading data),
    # the ones the rules themselves name.
    named = set(known or []) | set(fields) | set(dataset.get("required_columns") or [])
    if dataset.get("primary_key"):
        named.add(dataset["primary_key"])

    for rule in dataset.get("row_rules") or []:
        rule = rule or {}
        checks = {"must_equal", "calculation"} & set(rule)
        if not rule.get("name") or "field" not in rule or len(checks) != 1:
            problems.append(
                f"{name}: each row rule needs a name, a field, "
                "and either must_equal or calculation."
            )
        elif "calculation" in rule:
            column_exists(rule["field"], f"row rule '{rule['name']}' uses")
            parsed = parse_calculation(rule["calculation"])
            if parsed is None:
                problems.append(
                    f"{name}: row rule '{rule['name']}': a calculation is two columns "
                    "with + - * or / between them, such as quantity * unit_price."
                )
            else:
                column_exists(parsed[0], f"row rule '{rule['name']}' uses")
                column_exists(parsed[2], f"row rule '{rule['name']}' uses")
        else:
            column_exists(rule["field"], f"row rule '{rule['name']}' uses")
            parsed = parse_calculation(rule["must_equal"])
            if parsed and parsed[0] in named and parsed[2] in named:
                problems.append(
                    f"{name}: row rule '{rule['name']}' would compare {rule['field']} "
                    f"with the words '{rule['must_equal']}'. To check the sum, write "
                    f"calculation: {rule['must_equal']} instead of must_equal."
                )
        when = rule.get("when") or {}
        if when and ("field" not in when or not ({"equals", "in"} & set(when))):
            problems.append(f"{name}: a row rule's 'when' needs a field and equals or in.")

    return problems


def check_database_dataset(
    name: str, dataset: dict[str, Any], connections: dict[str, Any]
) -> list[str]:
    """The settings for a dataset read from a live database."""
    in_database = {"database", "query", "where", "limit"} & set(dataset)
    if not in_database:
        return []
    if not dataset.get("database"):
        return [f"{name}: {', '.join(sorted(in_database))} only apply with database:."]

    problems: list[str] = []
    if dataset.get("source"):
        problems.append(f"{name}: has both a source file and a database. Pick one.")
    if dataset["database"] not in connections:
        problems.append(
            f"{name}: database '{dataset['database']}' is not listed under connections."
        )
    if "sheet" in dataset:
        problems.append(f"{name}: sheet is for Excel files, not databases.")
    has_table, has_query = bool(dataset.get("table")), "query" in dataset
    if has_table == has_query:
        problems.append(f"{name}: needs a table or a query (one, not both).")
    if has_query and (problem := query_problem(dataset["query"])):
        problems.append(f"{name}: {problem}")
    if "where" in dataset:
        if has_query:
            problems.append(f"{name}: where only applies to a table. Put it in the query.")
        elif not isinstance(dataset["where"], str) or not dataset["where"].strip():
            problems.append(f"{name}: where should be a condition, such as status = 'paid'.")
        elif problem := query_problem(f"SELECT 1 WHERE {dataset['where']}"):
            problems.append(f"{name}: where must be a single condition, with no ;.")
    if "limit" in dataset:
        limit = dataset["limit"]
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
            problems.append(f"{name}: limit must be a whole number of rows, such as 100000.")
    return problems


def check_field(label: str, rules: dict[str, Any]) -> list[str]:
    if not isinstance(rules, dict):
        return [f"{label}: its checks should be listed underneath it."]

    problems = [
        f"{label}: '{unknown}' is not a check GoodToLoad knows."
        for unknown in sorted(set(rules) - FIELD_KEYS)
    ]
    kind = rules.get("type")
    if kind is not None and kind not in TYPES:
        problems.append(
            f"{label}: type '{kind}' is not one GoodToLoad knows. Use {', '.join(TYPES)}."
        )
    if "format" in rules and rules["format"] not in DATE_FORMAT_LABELS:
        options = ", ".join(DATE_FORMAT_LABELS)
        problems.append(
            f"{label}: date format '{rules['format']}' is not supported. Use one of {options}."
        )
    if "format" in rules and kind != "date":
        problems.append(f"{label}: a date format only applies to type: date.")
    if "min" in rules:
        if kind != "decimal":
            problems.append(f"{label}: a lowest value only applies to type: decimal.")
        if isinstance(rules["min"], bool) or not isinstance(rules["min"], int | float):
            problems.append(f"{label}: the lowest value must be a number.")
    if rules.get("not_future") and kind != "date":
        problems.append(f"{label}: 'not in the future' only applies to type: date.")
    allowed = rules.get("allowed_values")
    if allowed is not None and (not isinstance(allowed, list) or not allowed):
        problems.append(f"{label}: allowed_values must be a list with at least one value.")
    for flag in ("required", "not_future", "trim", "consistent_case"):
        if flag in rules and not isinstance(rules[flag], bool):
            problems.append(f"{label}: {flag} must be true or false.")
    return problems


def check_reconciliation(rules: object, datasets: dict[str, Any]) -> list[str]:
    if not rules:
        return []
    if not isinstance(rules, list):
        return ["reconciliation_rules should be a list."]

    problems: list[str] = []
    for rule in rules:
        rule = rule or {}
        name = rule.get("name", "a reconciliation rule")
        if rule.get("dataset") not in datasets:
            problems.append(f"{name}: dataset '{rule.get('dataset')}' is not in the rules.")
        target = rule.get("equals_sum") or rule.get("requires_match")
        if not target:
            problems.append(f"{name}: needs equals_sum or requires_match.")
        elif target.get("dataset") not in datasets:
            problems.append(
                f"{name}: it refers to '{target.get('dataset')}', which is not in the rules."
            )
        if (
            "equals_sum" in rule
            and rule["equals_sum"].get("expression") not in SUPPORTED_EXPRESSIONS
        ):
            problems.append(f"{name}: the only supported sum is {SUPPORTED_EXPRESSIONS[0]}.")
    return problems


def match_sources(config: dict[str, Any], available: list[str]) -> list[str]:
    """Point each dataset's source at the file that was actually provided.

    A rules file saved next to data/customers.csv names that path; dropped
    into the browser with customers.csv, only the file name can match. Edits
    config in place and returns a problem for each source with no file.
    """
    by_name = {path.rsplit("/", 1)[-1].lower(): path for path in available}
    problems = []
    for name, dataset in (config.get("datasets") or {}).items():
        if isinstance(dataset, dict) and dataset.get("database"):
            problems.append(
                f"{name}: reads a live database, which only the command line can do. "
                "Export the table to CSV, JSON or SQLite and add that file instead."
            )
            continue
        if not isinstance(dataset, dict) or not dataset.get("source"):
            continue
        wanted = str(dataset["source"]).replace("\\", "/").rsplit("/", 1)[-1]
        found = by_name.get(wanted.lower())
        if found:
            dataset["source"] = found
        else:
            problems.append(
                f"{name}: the rules expect a file called {wanted}, which was not provided."
            )
    return problems
