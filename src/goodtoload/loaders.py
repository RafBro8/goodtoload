"""Reading tables from the files people actually have.

Real exports are rarely the tidy comma-separated UTF-8 the samples use. A
European accounting tool writes semicolons, an old system writes tabs, Excel
on Windows saves "CSV" in Windows-1252, and most small businesses simply have
a spreadsheet. Everything here turns those into the same thing: a header and
a list of rows of strings, so the checks never need to know where the data
came from.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from datetime import date, datetime, time
from pathlib import Path

EXCEL_SUFFIXES = {".xlsx", ".xlsm"}
TEXT_SUFFIXES = {".csv", ".tsv", ".txt"}
JSON_SUFFIXES = {".json"}
JSON_LINES_SUFFIXES = {".jsonl", ".ndjson"}
SQLITE_SUFFIXES = {".db", ".sqlite", ".sqlite3"}

# Tried in order. UTF-8 (with or without the byte-order mark Excel adds)
# covers almost everything modern; Windows-1252 is what Excel on Windows
# writes when you choose plain "CSV"; Latin-1 never fails, so it is last.
ENCODINGS = ("utf-8-sig", "cp1252", "latin-1")
ENCODING_LABELS = {"utf-8-sig": "UTF-8", "cp1252": "Windows-1252", "latin-1": "Latin-1"}

DELIMITERS = ",;\t|"
DELIMITER_LABELS = {",": "comma", ";": "semicolon", "\t": "tab", "|": "pipe"}


class UnsupportedFileError(ValueError):
    """A file GoodToLoad cannot read, with a message a person can act on."""


@dataclass(frozen=True)
class Table:
    columns: list[str]
    rows: list[list[str]]
    #: How the file was read, in words: "comma-separated, UTF-8".
    read_as: str
    #: Spreadsheet row numbers (header = 1) whose cell count differs from the
    #: header's, with the count found. Usually a value containing the
    #: separator that was not quoted, which shifts every column after it.
    ragged: dict[int, int] = field(default_factory=dict)
    #: Header problems, as (column name it was given, what was wrong).
    header_notes: list[tuple[str, str]] = field(default_factory=list)


def read_table(path: Path, sheet: str | None = None, table: str | None = None) -> Table:
    """One table from a file. sheet picks an Excel sheet; table picks a list
    of records in a JSON file or a table in a SQLite database."""
    suffix = path.suffix.lower()
    if suffix in EXCEL_SUFFIXES:
        return read_excel(path, sheet)
    if suffix == ".xls":
        raise UnsupportedFileError(
            f"{path.name} is an old-style Excel file (.xls). Open it in Excel and "
            "save it as .xlsx, then try again."
        )
    if suffix in JSON_SUFFIXES:
        return read_json(path, table)
    if suffix in JSON_LINES_SUFFIXES:
        return read_json_lines(path)
    if suffix in SQLITE_SUFFIXES:
        return read_sqlite(path, table)
    if suffix in TEXT_SUFFIXES or not suffix:
        return read_delimited(path)
    raise UnsupportedFileError(
        f"{path.name} is not a file GoodToLoad can read. Use CSV, Excel (.xlsx), JSON or SQLite."
    )


# ---------- JSON and JSON Lines ----------
#
# An API dump or a store export is a list of records, each an object. Every
# record becomes a row and every key a column, in the order keys first
# appear. Nested objects flatten into dotted columns (address.city), so a
# check can point at them; lists stay in one cell as JSON text, because a
# list of line items is a table of its own rather than a column.


def read_json(path: Path, table: str | None = None) -> Table:
    data = load_json(path)
    tables = json_record_lists(data)
    if not tables:
        raise UnsupportedFileError(
            f"{path.name} does not hold a list of records, so there are no rows to check. "
            "GoodToLoad reads JSON shaped like [{...}, {...}], or an object holding such lists."
        )
    if table is None:
        table = next(iter(tables))
    if table not in tables:
        raise UnsupportedFileError(f"{path.name} has no list of records called '{table}'.")
    where = "" if table == "" else f" under '{table}'"
    return records_table(tables[table], read_as=f"JSON, records{where}")


def json_tables(path: Path) -> list[str]:
    """The record lists in a JSON file: "" for a file that is one list,
    otherwise the key each list sits under."""
    return list(json_record_lists(load_json(path)))


def load_json(path: Path) -> object:
    import json

    text, _ = decode(path.read_bytes())
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        raise UnsupportedFileError(
            f"{path.name} is not valid JSON (line {error.lineno}: {error.msg})."
        ) from error


def json_record_lists(data: object) -> dict[str, list[dict]]:
    """The lists of objects in a JSON document, keyed by where they are."""
    if is_record_list(data):
        return {"": data}  # type: ignore[dict-item]
    if isinstance(data, dict):
        return {key: value for key, value in data.items() if is_record_list(value)}
    return {}


def is_record_list(value: object) -> bool:
    return (
        isinstance(value, list) and bool(value) and all(isinstance(item, dict) for item in value)
    )


def read_json_lines(path: Path) -> Table:
    import json

    text, _ = decode(path.read_bytes())
    records = []
    for number, line in enumerate(text.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            record = json.loads(line)
        except json.JSONDecodeError as error:
            raise UnsupportedFileError(
                f"Line {number} of {path.name} is not valid JSON ({error.msg})."
            ) from error
        if not isinstance(record, dict):
            raise UnsupportedFileError(f"Line {number} of {path.name} is not a record ({{...}}).")
        records.append(record)
    if not records:
        raise UnsupportedFileError(f"{path.name} has no records in it.")
    return records_table(records, read_as="JSON Lines, one record per line")


def records_table(records: list[dict], read_as: str) -> Table:
    flat = [flatten(record) for record in records]
    columns: list[str] = []
    seen: set[str] = set()
    for record in flat:
        for key in record:
            if key not in seen:
                seen.add(key)
                columns.append(key)
    rows = [[record.get(column, "") for column in columns] for record in flat]
    return to_table([columns, *rows], read_as=read_as)


def flatten(record: dict, prefix: str = "") -> dict[str, str]:
    import json

    out: dict[str, str] = {}
    for key, value in record.items():
        name = f"{prefix}{key}"
        if isinstance(value, dict) and value:
            out.update(flatten(value, f"{name}."))
        elif isinstance(value, list | dict):
            out[name] = json.dumps(value, ensure_ascii=False) if value else ""
        else:
            out[name] = cell_text(value)
    return out


# ---------- SQLite ----------
#
# A single-file database: each table is a dataset. The database also says
# which column identifies each row and which columns point at other
# tables, and those declarations are better evidence than any guess, so
# sqlite_keys hands them to the suggested rules. Live databases (databases.py)
# describe their keys the same way.


def read_sqlite(path: Path, table: str | None = None) -> Table:
    tables = sqlite_tables(path)
    if not tables:
        raise UnsupportedFileError(f"{path.name} has no tables in it.")
    if table is None:
        table = tables[0]
    if table not in tables:
        raise UnsupportedFileError(f"{path.name} has no table called '{table}'.")
    with open_sqlite(path) as db:
        cursor = db.execute(f'SELECT * FROM "{table}"')
        columns = [description[0] for description in cursor.description]
        rows = [[sqlite_text(value) for value in row] for row in cursor.fetchall()]
    return to_table([columns, *rows], read_as=f"SQLite table '{table}'")


def sqlite_tables(path: Path) -> list[str]:
    with open_sqlite(path) as db:
        return [
            name
            for (name,) in db.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' "
                "AND name NOT LIKE 'sqlite_%' ORDER BY rowid"
            )
        ]


@dataclass(frozen=True)
class DeclaredKeys:
    #: The single-column primary key, if the table declares one.
    primary_key: str | None
    #: (column, other table, other column) for each declared foreign key.
    references: list[tuple[str, str, str]]


def sqlite_keys(path: Path, table: str) -> DeclaredKeys:
    with open_sqlite(path) as db:
        info = db.execute(f'PRAGMA table_info("{table}")').fetchall()
        keys = [row[1] for row in sorted(info, key=lambda r: r[5]) if row[5] > 0]
        foreign = db.execute(f'PRAGMA foreign_key_list("{table}")').fetchall()
    references = []
    for row in foreign:
        # id, seq, table, from, to; "to" is empty when it means the other
        # table's primary key, which is then looked up.
        other, column, other_column = row[2], row[3], row[4]
        if not other_column:
            other_column = sqlite_keys(path, other).primary_key
        if other_column:
            references.append((column, other, other_column))
    return DeclaredKeys(primary_key=keys[0] if len(keys) == 1 else None, references=references)


def open_sqlite(path: Path):  # noqa: ANN201 - a sqlite3.Connection, imported lazily
    import sqlite3
    from contextlib import closing

    try:
        db = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
        db.execute("SELECT 1 FROM sqlite_master LIMIT 1")
    except sqlite3.DatabaseError as error:
        raise UnsupportedFileError(
            f"{path.name} could not be opened as a SQLite database. It may be damaged, "
            "or a different kind of database file."
        ) from error
    return closing(db)


def sqlite_text(value: object) -> str:
    if isinstance(value, bytes):
        return f"<{len(value)} bytes of binary data>"
    return cell_text(value)


def read_delimited(path: Path) -> Table:
    raw = path.read_bytes()
    text, encoding = decode(raw)
    delimiter = sniff_delimiter(text, default="\t" if path.suffix.lower() == ".tsv" else ",")
    records = list(csv.reader(io.StringIO(text, newline=""), delimiter=delimiter))
    return to_table(
        records,
        read_as=f"{DELIMITER_LABELS[delimiter]}-separated, {ENCODING_LABELS[encoding]}",
    )


def decode(raw: bytes) -> tuple[str, str]:
    for encoding in ENCODINGS:
        try:
            return raw.decode(encoding), encoding
        except UnicodeDecodeError:
            continue
    raise AssertionError("latin-1 decodes any bytes")  # pragma: no cover


def sniff_delimiter(text: str, default: str = ",") -> str:
    """The separator the header and first rows agree on.

    csv.Sniffer alone guesses wrongly on short or quoted files, so its answer
    is only taken when it is one of the four real-world separators and the
    header actually splits on it.
    """
    sample = "\n".join(text.splitlines()[:50])
    header = sample.split("\n", 1)[0]
    try:
        found = csv.Sniffer().sniff(sample, delimiters=DELIMITERS).delimiter
        if found in DELIMITERS and found in header:
            return found
    except csv.Error:
        pass
    # Fall back to whichever separator appears most in the header.
    counts = {d: header.count(d) for d in DELIMITERS}
    best = max(counts, key=lambda d: counts[d])
    return best if counts[best] > 0 else default


def read_excel(path: Path, sheet: str | None = None) -> Table:
    workbook = open_workbook(path)
    try:
        if sheet is None:
            worksheet = workbook.worksheets[0]
        elif sheet in workbook.sheetnames:
            worksheet = workbook[sheet]
        else:
            raise UnsupportedFileError(f"{path.name} has no sheet called '{sheet}'.")
        records = [
            [cell_text(value) for value in row] for row in worksheet.iter_rows(values_only=True)
        ]
        return to_table(records, read_as=f"Excel sheet '{worksheet.title}'")
    finally:
        workbook.close()


def excel_sheets(path: Path) -> list[str]:
    """The sheets that hold anything at all, in workbook order."""
    workbook = open_workbook(path)
    try:
        return [
            ws.title
            for ws in workbook.worksheets
            if any(
                any(value not in (None, "") for value in row)
                for row in ws.iter_rows(max_row=50, values_only=True)
            )
        ]
    finally:
        workbook.close()


def open_workbook(path: Path):  # noqa: ANN201 - openpyxl is optional, so no type to name
    try:
        from openpyxl import load_workbook
    except ImportError as error:  # pragma: no cover - depends on the install
        raise UnsupportedFileError(
            "Reading Excel files needs the openpyxl package: "
            "pip install 'goodtoload[excel]'"
        ) from error
    try:
        return load_workbook(path, read_only=True, data_only=True)
    except Exception as error:  # openpyxl raises several unrelated types
        raise UnsupportedFileError(
            f"{path.name} could not be opened as an Excel workbook. "
            "It may be damaged or password-protected."
        ) from error


def cell_text(value: object) -> str:
    """An Excel cell as the text a CSV export would have held."""
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, datetime):
        return value.date().isoformat() if value.time() == time(0) else value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else repr(value)
    return str(value)


def to_table(records: list[list[str]], read_as: str) -> Table:
    # Trailing blank rows are what Excel and many exports leave behind; they
    # are not data and should not be reported as empty records.
    while records and not any(cell.strip() for cell in records[-1]):
        records.pop()
    if not records:
        return Table(columns=[], rows=[], read_as=read_as)

    header = records[0]
    # Trailing empty header cells usually come with no data under them.
    width = len(header)
    while width and not header[width - 1].strip():
        width -= 1
    columns, header_notes = unique_names([name.strip() for name in header[:width]])

    rows: list[list[str]] = []
    ragged: dict[int, int] = {}
    for row_number, record in enumerate(records[1:], start=2):
        used = len(record)
        while used > width and not record[used - 1].strip():
            used -= 1
        if used != width and any(cell.strip() for cell in record):
            ragged[row_number] = used
        rows.append([*record[:width], *[""] * (width - len(record))])
    return Table(
        columns=columns, rows=rows, read_as=read_as, ragged=ragged, header_notes=header_notes
    )


def unique_names(names: list[str]) -> tuple[list[str], list[tuple[str, str]]]:
    """Blank headers get a placeholder and repeats get a number, so every
    column can be addressed, and each fix is noted so it gets reported rather
    than quietly papered over."""
    seen: dict[str, int] = {}
    result: list[str] = []
    notes: list[tuple[str, str]] = []
    for index, original in enumerate(names, start=1):
        name = original or f"column_{index}"
        if not original:
            notes.append((name, f"Column {index} has no name in the header row."))
        if name in seen:
            seen[name] += 1
            renamed = f"{name}_{seen[name]}"
            notes.append((renamed, f"The column name '{name}' appears more than once."))
            name = renamed
        else:
            seen[name] = 1
        result.append(name)
    return result, notes
