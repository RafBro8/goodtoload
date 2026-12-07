from __future__ import annotations

from datetime import date, datetime
from pathlib import Path

import pytest
from openpyxl import Workbook

from goodtoload.loaders import UnsupportedFileError, excel_sheets, read_table


def write(path: Path, text: str, encoding: str = "utf-8") -> Path:
    path.write_bytes(text.encode(encoding))
    return path


def test_reads_semicolons_in_windows_1252(tmp_path: Path) -> None:
    path = write(tmp_path / "prices.csv", "name;price\nCafé;3,50\nTea;2,00\n", "cp1252")
    table = read_table(path)

    assert table.columns == ["name", "price"]
    assert table.rows == [["Café", "3,50"], ["Tea", "2,00"]]
    assert table.read_as == "semicolon-separated, Windows-1252"


def test_reads_tabs_and_ignores_the_excel_byte_order_mark(tmp_path: Path) -> None:
    table = read_table(write(tmp_path / "stock.tsv", "﻿sku\tqty\nA1\t4\n"))

    assert table.columns == ["sku", "qty"]
    assert table.read_as == "tab-separated, UTF-8"


def test_a_quoted_comma_is_not_a_separator(tmp_path: Path) -> None:
    table = read_table(write(tmp_path / "c.csv", 'name,city\n"Smith, J",Mokena\n'))

    assert table.rows == [["Smith, J", "Mokena"]]
    assert table.ragged == {}


def test_rows_that_do_not_match_the_header_are_reported(tmp_path: Path) -> None:
    table = read_table(write(tmp_path / "c.csv", "a,b,c\n1,2,3\n4,5,6,7\n8,9\n"))

    assert table.ragged == {3: 4, 4: 2}
    # Short rows are padded so every row still lines up with the header.
    assert table.rows[2] == ["8", "9", ""]


def test_trailing_blank_rows_and_columns_are_not_data(tmp_path: Path) -> None:
    table = read_table(write(tmp_path / "c.csv", "a,b,\n1,2,\n,,\n,,\n"))

    assert table.columns == ["a", "b"]
    assert table.rows == [["1", "2"]]
    assert table.ragged == {}


def test_blank_and_repeated_column_names_are_named_and_noted(tmp_path: Path) -> None:
    table = read_table(write(tmp_path / "c.csv", "name,,name\nA,B,C\n"))

    assert table.columns == ["name", "column_2", "name_2"]
    assert [column for column, _ in table.header_notes] == ["column_2", "name_2"]


def test_excel_cells_read_the_way_a_csv_export_would(tmp_path: Path) -> None:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "Products"
    sheet.append(["sku", "price", "qty", "active", "added", "updated"])
    sheet.append(["A1", 2.5, 5.0, True, datetime(2026, 3, 4), date(2026, 3, 5)])
    workbook.create_sheet("Empty")
    workbook.save(tmp_path / "book.xlsx")

    table = read_table(tmp_path / "book.xlsx")

    assert table.columns == ["sku", "price", "qty", "active", "added", "updated"]
    assert table.rows == [["A1", "2.5", "5", "true", "2026-03-04", "2026-03-05"]]
    assert table.read_as == "Excel sheet 'Products'"
    assert excel_sheets(tmp_path / "book.xlsx") == ["Products"]


def test_an_old_excel_file_gets_advice_rather_than_garbage(tmp_path: Path) -> None:
    with pytest.raises(UnsupportedFileError, match="save it as .xlsx"):
        read_table(write(tmp_path / "old.xls", "not really excel"))
