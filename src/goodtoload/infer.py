"""Starter rules for a file that arrived without any.

When someone drops in their own spreadsheet there is no rules file saying
what "correct" means, so this reads the data and writes one. The rule of
thumb throughout: only switch a check on when the data itself makes the case
for it, overwhelmingly. A column that is 95% numbers and 5% "N/A" has an
opinion about what it should hold; a column that is 60% numbers does not,
and flagging the other 40% would bury real problems under noise.

The result is an ordinary rules dict, the same shape a hand-written YAML file
has, so it runs through the same engine and can be saved and edited later.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Callable
from datetime import datetime
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

from goodtoload.engine import EMAIL_PATTERN, LoadedDataset, load_dataset
from goodtoload.loaders import (
    EXCEL_SUFFIXES,
    JSON_SUFFIXES,
    SQLITE_SUFFIXES,
    DeclaredKeys,
    excel_sheets,
    json_tables,
    sqlite_keys,
    sqlite_tables,
)

#: Share of filled values that must agree before a check is switched on.
AGREEMENT = 0.9
#: Below this many filled values there isn't enough evidence for anything.
MIN_VALUES = 4
#: Deciding what a column holds looks at this many values at most, spread
#: evenly through the file. Testing all 100,000 values of a big export against
#: four date formats took most of a minute in the browser; 2,000 decide the
#: same thing in a fraction of a second. Smaller files are read in full.
SAMPLE = 2000

# Checked in this order; when a date like 03/04/2026 fits both US and day-first
# formats, the US reading wins because that is where most users are.
DATE_FORMATS = ("%Y-%m-%d", "%m/%d/%Y", "%d/%m/%Y", "%d.%m.%Y")

ID_NAME = re.compile(r"(^|[\s_-])(id|sku|code|no|number|ref|reference)$", re.IGNORECASE)
# Columns that look numeric but are labels: a ZIP+4 or a phone number with
# dashes is correct, not "not a number".
LABEL_NAME = re.compile(
    r"zip|postal|post_?code|phone|tel|fax|mobile|cell|account|ssn|ein|tax_?id|"
    r"(^|[\s_-])(id|sku|code|no|number|ref)$",
    re.IGNORECASE,
)
NON_NEGATIVE_NAME = re.compile(
    r"price|cost|amount|total|subtotal|qty|quantity|stock|inventory|count|units|weight",
    re.IGNORECASE,
)
PAST_DATE_NAME = re.compile(
    r"created|joined|signed|signup|registered|birth|dob|ordered|order_?date|"
    r"purchased|placed|hired|paid",
    re.IGNORECASE,
)
EMAIL_NAME = re.compile(r"e-?mail", re.IGNORECASE)
DATE_NAME = re.compile(
    r"date|(^|[\s_-])(day|dob)$|_at$|_on$|" + PAST_DATE_NAME.pattern, re.IGNORECASE
)


def suggest_config(paths: list[Path], base_dir: Path) -> dict[str, Any]:
    """A whole rules config for a set of files: one dataset per CSV, one per
    non-empty sheet of each workbook, one per list of records in a JSON file,
    and one per table of a SQLite database.

    Sources are written relative to base_dir, as a rules file would hold them.
    """
    datasets: dict[str, dict[str, Any]] = {}
    for path in paths:
        suffix = path.suffix.lower()
        # (setting, part) for each dataset in the file; (None, None) for a
        # file that is one table.
        parts: list[tuple[str | None, str | None]] = [(None, None)]
        if suffix in EXCEL_SUFFIXES:
            parts = [("sheet", s) for s in excel_sheets(path)] or parts
        elif suffix in JSON_SUFFIXES:
            # "" is a file that is one list: it needs no setting.
            parts = [("table", t) if t else (None, None) for t in json_tables(path)] or parts
        elif suffix in SQLITE_SUFFIXES:
            parts = [("table", t) for t in sqlite_tables(path)] or parts

        dataset_of: dict[str, str] = {}  # SQLite table -> dataset name
        for setting, part in parts:
            name = path.stem if part is None or len(parts) == 1 else f"{path.stem} {part}"
            name = unique_name(name, datasets)
            source: dict[str, Any] = {"source": path.relative_to(base_dir).as_posix()}
            if setting and part is not None:
                source[setting] = part
            sheet = part if setting == "sheet" else None
            table = part if setting == "table" else None
            datasets[name] = {**source, **suggest_rules(load_dataset(name, path, sheet, table))}
            if suffix in SQLITE_SUFFIXES and part is not None:
                dataset_of[part] = name

        if dataset_of:
            apply_declared_keys(lambda table, p=path: sqlite_keys(p, table), dataset_of, datasets)
    return {"datasets": datasets}


def apply_declared_keys(
    keys_of: Callable[[str], DeclaredKeys],
    dataset_of: dict[str, str],
    datasets: dict[str, dict[str, Any]],
) -> None:
    """A database says which column identifies each row and which point at
    other tables. That beats any guess from the values, so it replaces the
    guessed ID and adds a link check for every declared foreign key.

    dataset_of maps each table to its dataset name; keys_of reads a table's
    declared keys, from a SQLite file or a live database."""
    for table, name in dataset_of.items():
        keys = keys_of(table)
        rules = datasets[name]
        if keys.primary_key:
            rules["primary_key"] = keys.primary_key
            rules.get("fields", {}).get(keys.primary_key, {}).pop("required", None)
        links = [
            {"field": column, "references": {"dataset": dataset_of[other], "field": other_column}}
            for column, other, other_column in keys.references
            if other in dataset_of
        ]
        if links:
            rules["relationships"] = links


def unique_name(name: str, taken: dict[str, Any]) -> str:
    candidate, n = name, 2
    while candidate in taken:
        candidate, n = f"{name} ({n})", n + 1
    return candidate


def suggest_rules(dataset: LoadedDataset) -> dict[str, Any]:
    """Rules for one dataset, without its source (the caller knows that)."""
    rules: dict[str, Any] = {"unique_rows": True}
    rows = dataset.rows
    if not rows:
        return rules

    key = primary_key(dataset)
    if key:
        rules["primary_key"] = key

    fields: dict[str, dict[str, Any]] = {}
    for column in dataset.columns:
        raw = [row.get(column, "") for row in rows]
        filled = [value.strip() for value in raw if value.strip()]
        checks: dict[str, Any] = {"trim": True}

        blanks = len(rows) - len(filled)
        if column != key and len(rows) >= MIN_VALUES and filled and blanks:
            # Mostly filled, so the gaps are probably omissions. A single blank
            # in a small file is the classic case and fails a 90% bar on its
            # own (one in eight is 12.5%), so it counts as well.
            if len(filled) / len(rows) >= AGREEMENT or (blanks == 1 and len(rows) >= 5):
                checks["required"] = True

        if len(filled) >= MIN_VALUES and column != key:
            checks.update(value_checks(column, filled))

        fields[column] = checks

    rules["fields"] = fields
    return rules


def primary_key(dataset: LoadedDataset) -> str | None:
    """The column that identifies each row, if one plainly does.

    It has to be named like an ID and be filled in nearly every row. How
    unique it has to be depends on where it sits: an ID-named first column is
    almost always the key, so a few duplicates there are the problem to
    report (70% unique is enough). Further along, an ID-named column is as
    likely to be a reference to something else (customer_id in an orders
    file repeats legitimately), so it has to be 90% unique to count.
    """
    total = len(dataset.rows)
    for index, column in enumerate(dataset.columns):
        if not ID_NAME.search(column.strip()):
            continue
        filled = [row.get(column, "").strip() for row in dataset.rows]
        filled = [value for value in filled if value]
        if len(filled) < MIN_VALUES or len(filled) / total < AGREEMENT:
            continue
        needed = 0.7 if index == 0 else AGREEMENT
        if len(set(filled)) / len(filled) >= needed:
            return column
    return None


def value_checks(column: str, filled: list[str]) -> dict[str, Any]:
    """What a column's values say it should hold: an email, a date, a number,
    or one of a handful of categories."""
    all_filled, filled = filled, spread(filled, SAMPLE)
    if EMAIL_NAME.search(column) or share(filled, lambda v: "@" in v) >= AGREEMENT:
        if share(filled, lambda v: bool(EMAIL_PATTERN.match(v))) >= 0.5:
            return {"type": "email"}

    date_format = best_date_format(filled)
    if date_format:
        checks: dict[str, Any] = {"type": "date"}
        if date_format != "%Y-%m-%d":
            checks["format"] = date_format
        if PAST_DATE_NAME.search(column):
            checks["not_future"] = True
        return checks

    if not LABEL_NAME.search(column) and share(filled, is_number) >= AGREEMENT:
        checks = {"type": "decimal"}
        numbers = [Decimal(v) for v in filled if is_number(v)]
        # The name already says a price or quantity, so a lower bar of
        # evidence is enough: one negative in a handful of rows is the error.
        if NON_NEGATIVE_NAME.search(column) and share(numbers, lambda n: n >= 0) >= 0.8:
            checks["min"] = 0
        return checks

    # A category: few distinct values, each used repeatedly. Only these get
    # the spelling check, because in free text (names, notes) two rows that
    # differ only in capitals can be two different, correct things.
    distinct = {value.casefold() for value in all_filled}
    if len(distinct) <= max(2, len(all_filled) // 2):
        return {"consistent_case": True}

    return {}


def spread(values: list[str], limit: int) -> list[str]:
    """Up to limit values taken evenly from start to end, so a sample sees the
    whole file rather than only its first rows."""
    if len(values) <= limit:
        return values
    return [values[i * len(values) // limit] for i in range(limit)]


def best_date_format(values: list[str]) -> str | None:
    best: tuple[float, str] | None = None
    for date_format in DATE_FORMATS:
        score = share(values, lambda v, f=date_format: parses_as_date(v, f))
        if score >= AGREEMENT and (best is None or score > best[0]):
            best = (score, date_format)
    return best[1] if best else None


def parses_as_date(value: str, date_format: str) -> bool:
    try:
        datetime.strptime(value, date_format)
    except ValueError:
        return False
    return True


def is_number(value: str) -> bool:
    try:
        number = Decimal(value)
    except InvalidOperation:
        return False
    return number.is_finite()


def share(values: list[Any], test: Any) -> float:
    return sum(1 for value in values if test(value)) / len(values) if values else 0.0


# ---------------------------------------------------------------------------
# Questions: what the suggestions could not decide on their own.
#
# The suggestions only switch a check on when the data overwhelmingly asks
# for it. That keeps false alarms down, but it has a blind spot: a column
# that is messy enough is never given the check that would catch its mess.
# An "amount" column that is 80% numbers gets no number check, so its words
# and negatives go unreported, and a clean result would mean less than it
# seems. Where a column's name says what it should hold and no check covers
# it, the person is asked instead, and the answer decides.

#: Fewer filled values than this, and a question would be a guess about nothing.
MIN_FOR_QUESTION = 2


def open_questions(
    config: dict[str, Any], loaded: dict[str, LoadedDataset]
) -> list[dict[str, Any]]:
    """Yes/no questions about checks the rules leave out, each with the change
    to the rules that a yes makes.

    Every question has: id (stable across runs, so a "no" can be remembered),
    dataset, column, question (the sentence to ask), not_checked (the same
    thing as a phrase, for "Not checked yet: ..."), and patch: either
    {"primary_key": column} or {"field": {checks to add to the column}}.
    """
    questions: list[dict[str, Any]] = []
    for name, rules in config.get("datasets", {}).items():
        dataset = loaded.get(name)
        if dataset is None or not dataset.rows:
            continue
        fields = rules.get("fields") or {}
        linked = {r.get("field") for r in rules.get("relationships") or []}

        def ask(
            column: str,
            kind: str,
            question: str,
            not_checked: str,
            patch: dict[str, Any],
            name: str = name,
        ) -> None:
            questions.append(
                {
                    "id": f"{name}\u0000{column}\u0000{kind}",
                    "dataset": name,
                    "column": column,
                    "question": question,
                    "not_checked": not_checked,
                    "patch": patch,
                }
            )

        if not rules.get("primary_key"):
            for column in dataset.columns:
                if ID_NAME.search(column.strip()) and column not in linked:
                    values = filled_values(dataset, column)
                    if len(values) >= MIN_FOR_QUESTION:
                        ask(
                            column,
                            "unique",
                            repeat_note(column, values)
                            + f"Should every {column} be different, one per row?",
                            f"whether every {column} is different",
                            {"primary_key": column},
                        )
                    break  # only the first ID-like column can be the row's own ID

        for column in dataset.columns:
            if column == rules.get("primary_key") or column in linked:
                continue
            checks = fields.get(column) or {}
            kind = checks.get("type")
            values = filled_values(dataset, column)
            if len(values) < MIN_FOR_QUESTION:
                continue

            if EMAIL_NAME.search(column):
                if kind != "email":
                    ask(
                        column,
                        "email",
                        f"Should every {column} be a real email address, like name@example.com?",
                        f"whether {column} holds real email addresses",
                        {"field": {"type": "email"}},
                    )
            elif NON_NEGATIVE_NAME.search(column) and not LABEL_NAME.search(column):
                if kind is None:
                    ask(
                        column,
                        "number",
                        f"Should {column} always be a number, and never negative?",
                        f"whether {column} is a number that is not negative",
                        {"field": {"type": "decimal", "min": 0}},
                    )
                elif kind == "decimal" and "min" not in checks:
                    ask(
                        column,
                        "not_negative",
                        f"Should {column} never be negative?",
                        f"whether {column} is ever negative",
                        {"field": {"min": 0}},
                    )
            elif DATE_NAME.search(column) and kind is None:
                date_format = likeliest_date_format(values)
                if date_format:
                    patch: dict[str, Any] = {"type": "date"}
                    if date_format != "%Y-%m-%d":
                        patch["format"] = date_format
                    if PAST_DATE_NAME.search(column):
                        patch["not_future"] = True
                    example = datetime(2026, 3, 31).strftime(date_format)
                    future = " and never in the future" if "not_future" in patch else ""
                    ask(
                        column,
                        "date",
                        f"Should {column} always be a real date, written like {example}{future}?",
                        f"whether {column} holds real dates",
                        {"field": patch},
                    )
    return questions


def repeat_note(column: str, values: list[str]) -> str:
    """"customer_id C-1 appears 2 times. " when a value repeats, else "".

    Too few rows to infer a key means the uniqueness check only exists as a
    question, so a repeated ID would otherwise go unmentioned until the
    question is answered. Naming the repeat makes the question answer itself.
    """
    counts = Counter(values)
    repeated = [(value, n) for value, n in counts.items() if n > 1]
    if not repeated:
        return ""
    value, n = max(repeated, key=lambda item: item[1])
    others = len(repeated) - 1
    more = ""
    if others:
        more = f", and {others} other {'value repeats' if others == 1 else 'values repeat'}"
    return f"{column} {value} appears {n} times{more}. "


def filled_values(dataset: LoadedDataset, column: str) -> list[str]:
    return [v for v in (row.get(column, "").strip() for row in dataset.rows) if v]


def likeliest_date_format(values: list[str]) -> str | None:
    """The date format most values are written in, as long as at least half
    are dates at all: below that, the column holds something else."""
    sample = spread(values, SAMPLE)
    scored = [(share(sample, lambda v, f=f: parses_as_date(v, f)), f) for f in DATE_FORMATS]
    best_share, best = max(scored, key=lambda pair: pair[0])  # the first, on a tie
    return best if best_share >= 0.5 else None
