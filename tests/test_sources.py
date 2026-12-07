from __future__ import annotations

import json
import sqlite3
from collections import Counter
from pathlib import Path

import pytest

from goodtoload.engine import run_config
from goodtoload.infer import suggest_config
from goodtoload.loaders import UnsupportedFileError, json_tables, read_table


def write_json(path: Path, data: object) -> Path:
    path.write_text(json.dumps(data), encoding="utf-8")
    return path


# ---------- JSON ----------


def test_a_list_of_records_becomes_rows_with_nested_fields_flattened(tmp_path: Path) -> None:
    path = write_json(
        tmp_path / "customers.json",
        [
            {"id": 1, "name": "Ann", "address": {"city": "Mokena", "zip": "60448"}, "vip": True},
            {"id": 2, "name": "Bob", "tags": ["new", "local"], "address": {"city": "Frankfort"}},
        ],
    )

    table = read_table(path)

    assert table.columns == ["id", "name", "address.city", "address.zip", "vip", "tags"]
    assert table.rows == [
        ["1", "Ann", "Mokena", "60448", "true", ""],
        ["2", "Bob", "Frankfort", "", "", '["new", "local"]'],
    ]
    assert table.read_as == "JSON, records"


def test_an_export_holding_several_lists_offers_each_as_a_table(tmp_path: Path) -> None:
    path = write_json(
        tmp_path / "shop.json",
        {
            "exported": "2026-12-02",
            "products": [{"sku": "A1"}, {"sku": "A2"}],
            "customers": [{"email": "a@x.com"}],
        },
    )

    assert json_tables(path) == ["products", "customers"]
    assert read_table(path, table="customers").rows == [["a@x.com"]]
    assert read_table(path, table="customers").read_as == "JSON, records under 'customers'"


def test_json_that_isnt_records_says_what_it_needs(tmp_path: Path) -> None:
    with pytest.raises(UnsupportedFileError, match="list of records"):
        read_table(write_json(tmp_path / "config.json", {"theme": "dark"}))
    (tmp_path / "broken.json").write_text('[{"id": 1},', encoding="utf-8")
    with pytest.raises(UnsupportedFileError, match="is not valid JSON"):
        read_table(tmp_path / "broken.json")


def test_json_lines_reads_one_record_per_line_and_names_a_bad_line(tmp_path: Path) -> None:
    good = tmp_path / "events.jsonl"
    good.write_text('{"id": 1, "kind": "view"}\n\n{"id": 2, "kind": "buy"}\n', encoding="utf-8")
    assert read_table(good).rows == [["1", "view"], ["2", "buy"]]

    bad = tmp_path / "bad.ndjson"
    bad.write_text('{"id": 1}\n{"id": \n', encoding="utf-8")
    with pytest.raises(UnsupportedFileError, match="Line 2"):
        read_table(bad)


def test_a_json_upload_gets_checks_like_any_other_file(tmp_path: Path) -> None:
    records = [{"order_id": f"O-{n}", "email": f"c{n}@x.com", "total": "10.00"} for n in range(8)]
    records[3]["email"] = "broken@"
    records[5]["order_id"] = "O-1"
    write_json(tmp_path / "orders.json", records)

    config = suggest_config([tmp_path / "orders.json"], tmp_path)
    result = run_config(config, tmp_path)

    assert "table" not in config["datasets"]["orders"]  # one list: nothing to choose
    assert Counter(i.rule for i in result.issues) == Counter(
        {"email_format": 1, "primary_key_unique": 1}
    )


# ---------- SQLite ----------


def make_shop_db(path: Path) -> Path:
    db = sqlite3.connect(path)
    db.executescript(
        """
        CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT, joined TEXT);
        CREATE TABLE orders (
            order_no TEXT PRIMARY KEY,
            customer_id INTEGER REFERENCES customers(id),
            total REAL
        );
        INSERT INTO customers VALUES
            (1, 'ann@x.com', '2026-01-02'), (2, 'bob@x.com', '2026-01-03'),
            (3, 'cy@x.com', '2026-01-04'), (4, 'di@x.com', '2026-01-05'),
            (5, 'ed@x.com', '2026-01-06');
        INSERT INTO orders VALUES
            ('A', 1, 10.5), ('B', 2, 20.0), ('C', 9, 15.0), ('D', 3, 5.25), ('E', 4, NULL);
        """
    )
    db.commit()
    db.close()
    return path


def test_each_table_of_a_database_is_read_with_its_values_as_text(tmp_path: Path) -> None:
    path = make_shop_db(tmp_path / "shop.db")

    orders = read_table(path, table="orders")

    assert orders.columns == ["order_no", "customer_id", "total"]
    assert orders.rows[0] == ["A", "1", "10.5"]
    assert orders.rows[1] == ["B", "2", "20"]  # a whole number reads like a CSV would show it
    assert orders.rows[4][2] == ""  # NULL is an empty cell
    assert orders.read_as == "SQLite table 'orders'"


def test_a_database_s_own_keys_and_links_become_checks(tmp_path: Path) -> None:
    make_shop_db(tmp_path / "shop.db")

    config = suggest_config([tmp_path / "shop.db"], tmp_path)
    result = run_config(config, tmp_path)

    orders = config["datasets"]["shop orders"]
    assert orders["table"] == "orders"
    assert orders["primary_key"] == "order_no"
    assert orders["relationships"] == [
        {"field": "customer_id", "references": {"dataset": "shop customers", "field": "id"}}
    ]
    # Order C belongs to customer 9, who doesn't exist; the empty total on
    # order E is flagged because the rest of the column is filled in.
    assert sorted((i.dataset, i.rule, i.row_number) for i in result.issues) == [
        ("shop orders", "relationship_exists", 4),
        ("shop orders", "required_value", 6),
    ]


def test_a_file_that_isnt_a_database_says_so(tmp_path: Path) -> None:
    (tmp_path / "notes.db").write_text("just some text", encoding="utf-8")
    with pytest.raises(UnsupportedFileError, match="could not be opened as a SQLite database"):
        read_table(tmp_path / "notes.db")
