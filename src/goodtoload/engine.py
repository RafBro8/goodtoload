from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace
from dataclasses import field as dataclass_field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from operator import mul
from pathlib import Path
from typing import Any

import yaml

from goodtoload.loaders import read_table

# A deliberately plain shape check: something@somewhere.tld, no spaces. It
# catches the typos that bounce (missing @, missing dot, a stray space)
# without pretending to validate every address the standard allows.
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s.]+$")

#: strptime formats a date rule may name, and how to say them to a person.
DATE_FORMAT_LABELS = {
    "%Y-%m-%d": "YYYY-MM-DD",
    "%m/%d/%Y": "MM/DD/YYYY",
    "%d/%m/%Y": "DD/MM/YYYY",
    "%d.%m.%Y": "DD.MM.YYYY",
}


@dataclass(frozen=True)
class DataIssue:
    dataset: str
    rule: str
    message: str
    severity: str = "HIGH"
    row_number: int | None = None
    field: str | None = None
    actual_value: str | None = None
    #: Which record the row is, where a row number alone wouldn't find it:
    #: "order_id 1043" for a row read from a database.
    row_key: str | None = None


@dataclass(frozen=True)
class AuditResult:
    dataset_count: int
    rows_checked: int
    issues: list[DataIssue]

    @property
    def failed(self) -> bool:
        return bool(self.issues)

    @property
    def quality_score(self) -> float:
        """The share of rows with no problems, as a percentage.

        Counted by row rather than by problem (it was problems per row until
        30 Nov 2026), so one bad row with three things wrong costs one row,
        not three, and the number means what it sounds like: 80 is "eight
        rows in ten are clean". A problem that belongs to no row, such as a
        missing column, counts as one bad row.
        """
        if self.rows_checked == 0:
            return 100.0

        bad_rows = {(i.dataset, i.row_number) for i in self.issues if i.row_number is not None}
        whole_file = sum(1 for i in self.issues if i.row_number is None)
        score = 100 * (self.rows_checked - len(bad_rows) - whole_file) / self.rows_checked
        return max(round(score, 2), 0.0)

    @property
    def status(self) -> str:
        return "FAILED" if self.failed else "PASSED"


@dataclass(frozen=True)
class LoadedDataset:
    name: str
    rows: list[dict[str, str]]
    columns: list[str] = dataclass_field(default_factory=list)
    #: How the file was read, e.g. "semicolon-separated, Windows-1252".
    read_as: str = ""
    #: Row number -> how many cells it had, for rows that don't match the header.
    ragged: dict[int, int] = dataclass_field(default_factory=dict)
    header_notes: list[tuple[str, str]] = dataclass_field(default_factory=list)
    #: For a database table: the column that names each row in a report.
    key_column: str | None = None
    #: For a database table read only in part: which of some values exist in
    #: a column of the whole table, so links into it aren't misreported.
    lookup: Callable[[str, Iterable[str]], set[str]] | None = None


def run_audit(config_path: Path) -> AuditResult:
    return run_config(load_config(config_path), config_base_dir(config_path))


def config_base_dir(config_path: Path) -> Path:
    """Where a rules file's sources are relative to: the project root for a
    file kept in rules/, otherwise the file's own folder."""
    return config_path.parent.parent if config_path.parent.name == "rules" else config_path.parent


def run_config(config: dict[str, Any], base_dir: Path) -> AuditResult:
    """Run rules that are already in memory, e.g. suggested for an upload."""
    return audit_loaded(config, load_datasets(config, base_dir))


def load_datasets(config: dict[str, Any], base_dir: Path) -> dict[str, LoadedDataset]:
    """Every dataset the rules name, from files or from databases."""
    datasets_config = config.get("datasets", {})
    loaded: dict[str, LoadedDataset] = {}

    from_databases = {name: d for name, d in datasets_config.items() if d.get("database")}
    if from_databases:
        # Imported only here: the website runs this module without SQLAlchemy.
        from goodtoload.databases import load_database_datasets

        loaded.update(load_database_datasets(config.get("connections") or {}, from_databases))

    for name, dataset_config in datasets_config.items():
        if name not in loaded:
            loaded[name] = load_dataset(
                name,
                base_dir / dataset_config["source"],
                dataset_config.get("sheet"),
                dataset_config.get("table"),
            )
    return {name: loaded[name] for name in datasets_config}


def audit_loaded(config: dict[str, Any], loaded: dict[str, LoadedDataset]) -> AuditResult:
    """Run the rules over datasets that are already read."""
    datasets_config = config.get("datasets", {})
    issues: list[DataIssue] = []

    for dataset_name, dataset_config in datasets_config.items():
        dataset = loaded[dataset_name]
        issues.extend(validate_structure(dataset))
        issues.extend(validate_required_columns(dataset, dataset_config))
        issues.extend(validate_primary_key(dataset, dataset_config))
        issues.extend(validate_unique_rows(dataset, dataset_config))
        issues.extend(validate_fields(dataset, dataset_config))
        issues.extend(validate_consistency(dataset, dataset_config))
        issues.extend(validate_row_rules(dataset, dataset_config))

    for dataset_name, dataset_config in datasets_config.items():
        issues.extend(validate_relationships(loaded[dataset_name], dataset_config, loaded))

    issues.extend(validate_reconciliation_rules(config.get("reconciliation_rules", []), loaded))

    return AuditResult(
        dataset_count=len(loaded),
        rows_checked=sum(len(dataset.rows) for dataset in loaded.values()),
        issues=name_rows(issues, loaded),
    )


def name_rows(issues: list[DataIssue], loaded: dict[str, LoadedDataset]) -> list[DataIssue]:
    """Add the record's key to problems found in database rows: "row 5,233"
    finds nothing in a database, "order_id 1043" does."""
    named = []
    for issue in issues:
        dataset = loaded.get(issue.dataset)
        if dataset and dataset.key_column and issue.row_number is not None:
            index = issue.row_number - 2
            if 0 <= index < len(dataset.rows):
                value = dataset.rows[index].get(dataset.key_column, "").strip()
                if value:
                    issue = replace(issue, row_key=f"{dataset.key_column} {value}")
        named.append(issue)
    return named


def load_config(config_path: Path) -> dict[str, Any]:
    with config_path.open(encoding="utf-8") as file:
        return yaml.safe_load(file) or {}


def load_dataset(
    name: str, source_path: Path, sheet: str | None = None, table_name: str | None = None
) -> LoadedDataset:
    table = read_table(source_path, sheet, table_name)
    return LoadedDataset(
        name=name,
        rows=[dict(zip(table.columns, row, strict=True)) for row in table.rows],
        columns=table.columns,
        read_as=table.read_as,
        ragged=table.ragged,
        header_notes=table.header_notes,
    )


def validate_structure(dataset: LoadedDataset) -> list[DataIssue]:
    """Problems with the shape of the file itself, found while reading it.

    Always checked, because no rules file can describe a header it doesn't
    know is broken.
    """
    issues = [
        DataIssue(
            dataset=dataset.name,
            rule="column_name",
            field=column,
            message=message,
            severity="MEDIUM",
        )
        for column, message in dataset.header_notes
    ]
    expected = len(dataset.columns)
    for row_number, found in sorted(dataset.ragged.items()):
        issues.append(
            DataIssue(
                dataset=dataset.name,
                rule="row_length",
                row_number=row_number,
                actual_value=str(found),
                message=(
                    f"Row has {found} values but the header has {expected} columns, "
                    "so the values may be in the wrong columns."
                ),
                severity="HIGH",
            )
        )
    return issues


def validate_unique_rows(dataset: LoadedDataset, dataset_config: dict[str, Any]) -> list[DataIssue]:
    if not dataset_config.get("unique_rows"):
        return []

    issues: list[DataIssue] = []
    seen: dict[tuple[str, ...], int] = {}
    for row_number, row in enumerate(dataset.rows, start=2):
        key = tuple(value.strip() for value in row.values())
        if not any(key):
            continue
        if key in seen:
            issues.append(
                DataIssue(
                    dataset=dataset.name,
                    rule="duplicate_row",
                    row_number=row_number,
                    message=f"Row is an exact copy of row {seen[key]}.",
                    severity="HIGH",
                )
            )
        else:
            seen[key] = row_number
    return issues


def validate_required_columns(
    dataset: LoadedDataset,
    dataset_config: dict[str, Any],
) -> list[DataIssue]:
    if not dataset.rows:
        return []

    actual_columns = set(dataset.rows[0].keys())
    issues = []

    for column in dataset_config.get("required_columns", []):
        if column not in actual_columns:
            issues.append(
                DataIssue(
                    dataset=dataset.name,
                    rule="required_column",
                    field=column,
                    message=f"Required column '{column}' is missing.",
                    severity="CRITICAL",
                )
            )

    return issues


def validate_primary_key(dataset: LoadedDataset, dataset_config: dict[str, Any]) -> list[DataIssue]:
    primary_key = dataset_config.get("primary_key")
    if not primary_key:
        return []

    issues: list[DataIssue] = []
    seen: dict[str, int] = {}

    for row_number, row in enumerate(dataset.rows, start=2):
        value = row.get(primary_key, "").strip()
        if not value:
            issues.append(
                DataIssue(
                    dataset=dataset.name,
                    rule="primary_key_required",
                    row_number=row_number,
                    field=primary_key,
                    message=f"Primary key '{primary_key}' is required.",
                    severity="CRITICAL",
                )
            )
            continue

        if value in seen:
            issues.append(
                DataIssue(
                    dataset=dataset.name,
                    rule="primary_key_unique",
                    row_number=row_number,
                    field=primary_key,
                    actual_value=value,
                    message=(
                        f"Duplicate primary key '{value}' also appears on row {seen[value]}."
                    ),
                    severity="CRITICAL",
                )
            )
        else:
            seen[value] = row_number

    return issues


def validate_fields(dataset: LoadedDataset, dataset_config: dict[str, Any]) -> list[DataIssue]:
    issues: list[DataIssue] = []

    for field, rules in dataset_config.get("fields", {}).items():
        for row_number, row in enumerate(dataset.rows, start=2):
            raw = row.get(field, "")
            value = raw.strip()

            if rules.get("trim") and value and raw != value:
                issues.append(
                    DataIssue(
                        dataset=dataset.name,
                        rule="extra_spaces",
                        row_number=row_number,
                        field=field,
                        actual_value=raw,
                        message=f"Value '{raw}' has {space_where(raw)}.",
                        severity="LOW",
                    )
                )

            if rules.get("required") and not value:
                issues.append(
                    DataIssue(
                        dataset=dataset.name,
                        rule="required_value",
                        row_number=row_number,
                        field=field,
                        message=f"Field '{field}' is required.",
                    )
                )
                continue

            if not value:
                continue

            if allowed_values := rules.get("allowed_values"):
                allowed = {str(allowed_value) for allowed_value in allowed_values}
                if value not in allowed:
                    issues.append(
                        DataIssue(
                            dataset=dataset.name,
                            rule="allowed_values",
                            row_number=row_number,
                            field=field,
                            actual_value=value,
                            message=(
                                f"Value '{value}' is not allowed. Expected one of: "
                                f"{', '.join(sorted(allowed))}."
                            ),
                        )
                    )

            if rules.get("type") == "decimal":
                issues.extend(validate_decimal(dataset.name, row_number, field, value, rules))

            if rules.get("type") == "date":
                issues.extend(validate_date(dataset.name, row_number, field, value, rules))

            if rules.get("type") == "email" and not EMAIL_PATTERN.match(value):
                issues.append(
                    DataIssue(
                        dataset=dataset.name,
                        rule="email_format",
                        row_number=row_number,
                        field=field,
                        actual_value=value,
                        message=f"'{value}' does not look like an email address.",
                    )
                )

    return issues


def validate_consistency(
    dataset: LoadedDataset,
    dataset_config: dict[str, Any],
) -> list[DataIssue]:
    """The same value spelled two ways: "Active", "ACTIVE", "active ".

    The most common spelling is taken as the intended one, and each other
    spelling of it is reported. Values that differ in more than capitals and
    spaces are left alone: telling a typo from a genuinely different value
    needs a list of allowed values, which is what allowed_values is for.
    """
    issues: list[DataIssue] = []

    for field, rules in dataset_config.get("fields", {}).items():
        if not rules.get("consistent_case"):
            continue

        spellings = Counter(
            row.get(field, "").strip() for row in dataset.rows if row.get(field, "").strip()
        )
        preferred: dict[str, str] = {}
        for spelling, _count in spellings.most_common():
            preferred.setdefault(spelling.casefold(), spelling)

        for row_number, row in enumerate(dataset.rows, start=2):
            value = row.get(field, "").strip()
            if not value:
                continue
            usual = preferred[value.casefold()]
            if value != usual:
                issues.append(
                    DataIssue(
                        dataset=dataset.name,
                        rule="inconsistent_spelling",
                        row_number=row_number,
                        field=field,
                        actual_value=value,
                        message=(
                            f"'{value}' is written differently from '{usual}', "
                            f"which appears {spellings[usual]} times."
                        ),
                        severity="MEDIUM",
                    )
                )

    return issues


def validate_decimal(
    dataset_name: str,
    row_number: int,
    field: str,
    value: str,
    rules: dict[str, Any],
) -> list[DataIssue]:
    try:
        decimal_value = Decimal(value)
    except InvalidOperation:
        return [
            DataIssue(
                dataset=dataset_name,
                rule="decimal_type",
                row_number=row_number,
                field=field,
                actual_value=value,
                message=f"Value '{value}' must be a decimal number.",
            )
        ]

    if "min" in rules and decimal_value < Decimal(str(rules["min"])):
        return [
            DataIssue(
                dataset=dataset_name,
                rule="min_value",
                row_number=row_number,
                field=field,
                actual_value=value,
                message=f"Value '{value}' must be greater than or equal to {rules['min']}.",
            )
        ]

    return []


def validate_date(
    dataset_name: str,
    row_number: int,
    field: str,
    value: str,
    rules: dict[str, Any],
) -> list[DataIssue]:
    date_format = rules.get("format", "%Y-%m-%d")
    parsed_date = parse_date(value, date_format)
    if parsed_date is None:
        label = DATE_FORMAT_LABELS.get(date_format, date_format)
        return [
            DataIssue(
                dataset=dataset_name,
                rule="date_type",
                row_number=row_number,
                field=field,
                actual_value=value,
                message=f"Value '{value}' must use {label} date format.",
            )
        ]

    if rules.get("not_future") and parsed_date > date.today():
        return [
            DataIssue(
                dataset=dataset_name,
                rule="not_future",
                row_number=row_number,
                field=field,
                actual_value=value,
                message=f"Date '{value}' cannot be in the future.",
            )
        ]

    return []


@lru_cache(maxsize=8192)
def parse_date(value: str, date_format: str) -> date | None:
    """A date, or None if it isn't one. Cached: a file holds the same few
    hundred dates many times over, and parsing each only once is most of the
    difference on a big export."""
    try:
        return datetime.strptime(value, date_format).date()
    except ValueError:
        return None


def validate_relationships(
    dataset: LoadedDataset,
    dataset_config: dict[str, Any],
    loaded: dict[str, LoadedDataset],
) -> list[DataIssue]:
    issues: list[DataIssue] = []

    for relationship in dataset_config.get("relationships", []):
        field = relationship["field"]
        reference = relationship["references"]
        reference_dataset = loaded[reference["dataset"]]
        reference_field = reference["field"]
        reference_values = {
            row.get(reference_field, "").strip()
            for row in reference_dataset.rows
            if row.get(reference_field, "").strip()
        }
        if reference_dataset.lookup is not None:
            # Only part of that table was read: what looks missing may simply
            # be in the part that wasn't, so ask the database about just those.
            unmatched = {
                value
                for row in dataset.rows
                if (value := row.get(field, "").strip()) and value not in reference_values
            }
            if unmatched:
                reference_values |= reference_dataset.lookup(reference_field, unmatched)

        for row_number, row in enumerate(dataset.rows, start=2):
            value = row.get(field, "").strip()
            if value and value not in reference_values:
                issues.append(
                    DataIssue(
                        dataset=dataset.name,
                        rule="relationship_exists",
                        row_number=row_number,
                        field=field,
                        actual_value=value,
                        message=(
                            f"Value '{value}' does not exist in "
                            f"{reference_dataset.name}.{reference_field}."
                        ),
                        severity="CRITICAL",
                    )
                )

    return issues


def validate_row_rules(dataset: LoadedDataset, dataset_config: dict[str, Any]) -> list[DataIssue]:
    issues: list[DataIssue] = []

    for rule in dataset_config.get("row_rules", []):
        for row_number, row in enumerate(dataset.rows, start=2):
            if not row_matches_condition(row, rule.get("when", {})):
                continue

            field = rule["field"]
            actual = row.get(field, "").strip()

            if "calculation" in rule:
                issue = check_calculation(dataset.name, rule, row, row_number)
                if issue:
                    issues.append(issue)
                continue

            if (
                "must_equal" in rule
                and decimal_or_text(actual) != decimal_or_text(rule["must_equal"])
            ):
                issues.append(
                    DataIssue(
                        dataset=dataset.name,
                        rule=rule["name"],
                        row_number=row_number,
                        field=field,
                        actual_value=actual,
                        message=(
                            f"Field '{field}' must equal {rule['must_equal']} "
                            f"when rule '{rule['name']}' applies."
                        ),
                    )
                )

    return issues


def validate_reconciliation_rules(
    rules: list[dict[str, Any]],
    loaded: dict[str, LoadedDataset],
) -> list[DataIssue]:
    issues: list[DataIssue] = []

    for rule in rules:
        if "equals_sum" in rule:
            issues.extend(validate_sum_reconciliation(rule, loaded))

        if "requires_match" in rule:
            issues.extend(validate_required_match(rule, loaded))

    return issues


def validate_sum_reconciliation(
    rule: dict[str, Any],
    loaded: dict[str, LoadedDataset],
) -> list[DataIssue]:
    source_dataset = loaded[rule["dataset"]]
    target_config = rule["equals_sum"]
    target_dataset = loaded[target_config["dataset"]]
    expected_totals = calculate_grouped_expression_sum(
        target_dataset,
        target_config["key"],
        target_config["expression"],
    )
    issues: list[DataIssue] = []

    for row_number, row in enumerate(source_dataset.rows, start=2):
        key_value = row.get(rule["key"], "").strip()
        actual = parse_decimal(row.get(rule["field"], "").strip())
        expected = expected_totals.get(key_value, Decimal("0"))

        if actual is None:
            continue

        if actual != expected:
            issues.append(
                DataIssue(
                    dataset=source_dataset.name,
                    rule=rule["name"],
                    row_number=row_number,
                    field=rule["field"],
                    actual_value=str(actual),
                    message=(
                        f"Expected {rule['field']} to equal {expected} based on "
                        f"{target_dataset.name}.{target_config['expression']}."
                    ),
                    severity="CRITICAL",
                )
            )

    return issues


def validate_required_match(
    rule: dict[str, Any],
    loaded: dict[str, LoadedDataset],
) -> list[DataIssue]:
    source_dataset = loaded[rule["dataset"]]
    match_config = rule["requires_match"]
    match_dataset = loaded[match_config["dataset"]]
    matching_keys = {
        row.get(match_config["key"], "").strip()
        for row in match_dataset.rows
        if row.get(match_config["field"], "").strip() == str(match_config["equals"])
    }
    issues: list[DataIssue] = []

    for row_number, row in enumerate(source_dataset.rows, start=2):
        if not row_matches_condition(row, rule.get("when", {})):
            continue

        key_value = row.get(rule["key"], "").strip()
        if key_value not in matching_keys:
            issues.append(
                DataIssue(
                    dataset=source_dataset.name,
                    rule=rule["name"],
                    row_number=row_number,
                    field=rule["key"],
                    actual_value=key_value,
                    message=(
                        f"Expected matching {match_dataset.name} record with "
                        f"{match_config['field']}={match_config['equals']}."
                    ),
                    severity="CRITICAL",
                )
            )

    return issues


#: Two columns and an operator, as a row rule's calculation writes it:
#: "quantity * unit_price", "subtotal + tax", "Unit Price * Qty". Spaces
#: around the operator let column names hold spaces or hyphens; without
#: spaces both names must be plain words.
_SPACED_CALCULATION = re.compile(r"^\s*(.+?)\s+([-+*/])\s+(.+?)\s*$")
_COMPACT_CALCULATION = re.compile(r"^\s*(\w+)\s*([-+*/])\s*(\w+)\s*$")
_OPERATOR_SYMBOL = {"+": "+", "-": "−", "*": "×", "/": "÷"}


def parse_calculation(text: object) -> tuple[str, str, str] | None:
    """("quantity", "*", "unit_price") for "quantity * unit_price", else None."""
    if not isinstance(text, str):
        return None
    match = _SPACED_CALCULATION.match(text) or _COMPACT_CALCULATION.match(text)
    return (match.group(1), match.group(2), match.group(3)) if match else None


def check_calculation(
    dataset_name: str, rule: dict[str, Any], row: dict[str, str], row_number: int
) -> DataIssue | None:
    """One row against a calculation rule: the field must equal left op right.

    Rows where any of the three values isn't a number are skipped: the
    column's own number check reports those, and a second message about the
    same cell would only be noise. Equal means equal to the cent, so
    0.1 + 0.2 and a total typed as 0.30 agree.
    """
    parsed = parse_calculation(rule["calculation"])
    if parsed is None:
        return None
    left_name, operator, right_name = parsed
    field = rule["field"]
    raw = row.get(field, "").strip()
    actual = parse_decimal(raw)
    left = parse_decimal(row.get(left_name, "").strip())
    right = parse_decimal(row.get(right_name, "").strip())
    values = (actual, left, right)
    if any(v is None or not v.is_finite() for v in values):
        return None
    if operator == "/" and right == 0:
        return None

    expected = {
        "+": left + right,
        "-": left - right,
        "*": left * right,
        "/": left / right,
    }[operator]
    if abs(actual - expected) < Decimal("0.005"):
        return None

    # Shown to the cent, or to as many places as the cell itself uses.
    places = max(2, -int(actual.as_tuple().exponent))
    shown = expected.quantize(Decimal(1).scaleb(-places))
    symbol = _OPERATOR_SYMBOL[operator]
    return DataIssue(
        dataset=dataset_name,
        rule=rule["name"],
        row_number=row_number,
        field=field,
        actual_value=raw,
        message=(
            f"{field} is {raw}, but {left_name} {symbol} {right_name} "
            f"is {shown}."
        ),
        severity=rule.get("severity", "HIGH"),
    )


def space_where(raw: str) -> str:
    """Where the stray spaces are, so the message shows what it complains about."""
    before = raw != raw.lstrip()
    after = raw != raw.rstrip()
    if before and after:
        return "spaces before and after it"
    return "a space before it" if before else "a space after it"


def calculate_grouped_expression_sum(
    dataset: LoadedDataset,
    key_field: str,
    expression: str,
) -> dict[str, Decimal]:
    if expression != "quantity * unit_price":
        raise ValueError(f"Unsupported reconciliation expression: {expression}")

    totals: dict[str, Decimal] = {}
    for row in dataset.rows:
        key = row.get(key_field, "").strip()
        quantity = parse_decimal(row.get("quantity", "").strip())
        unit_price = parse_decimal(row.get("unit_price", "").strip())
        if not key or quantity is None or unit_price is None:
            continue

        totals[key] = totals.get(key, Decimal("0")) + mul(quantity, unit_price)

    return totals


def row_matches_condition(row: dict[str, str], condition: dict[str, Any]) -> bool:
    if not condition:
        return True

    value = row.get(condition["field"], "").strip()
    if "equals" in condition:
        return value == str(condition["equals"])

    if "in" in condition:
        return value in {str(item) for item in condition["in"]}

    raise ValueError(f"Unsupported row condition: {condition}")


def decimal_or_text(value: object) -> Decimal | str:
    parsed = parse_decimal(str(value))
    return parsed if parsed is not None else str(value)


def parse_decimal(value: str) -> Decimal | None:
    try:
        return Decimal(value)
    except InvalidOperation:
        return None
