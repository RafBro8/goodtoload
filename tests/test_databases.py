"""Live databases: connections, reading, read-only safety, and the guided
goodtoload connect.

Everything runs against a SQLite file through the same code path as a server.
The same tests run against real PostgreSQL and MySQL when their URLs are set
(CI starts both):

    GOODTOLOAD_TEST_POSTGRES_URL=postgresql://postgres:pw@localhost:5432/shop
    GOODTOLOAD_TEST_MYSQL_URL=mysql://root:pw@localhost:3306/shop
"""

from __future__ import annotations

import os
import sys
from datetime import date
from pathlib import Path

import pytest
import yaml

from goodtoload.cli import main
from goodtoload.connect import Console, connection_name, run_connect
from goodtoload.databases import (
    Connection,
    Database,
    DatabaseError,
    build_url,
    connection_problems,
    create_engine,
    db_text,
    friendly_error,
    no_key_log,
    query_problem,
    resolve_connection,
    scrub,
    url_without_password,
)
from goodtoload.engine import run_config
from goodtoload.rulesfile import check_rules, match_sources

# ---------- Rules: what a connection may say (no database needed) ----------


def test_a_password_in_the_rules_file_is_refused() -> None:
    problems = connection_problems("shop", "postgresql://reader:secret@db.example.com/shop")

    assert len(problems) == 1
    assert "holds a password" in problems[0]
    assert "secret" not in problems[0]
    assert "env:" in problems[0]


@pytest.mark.parametrize(
    "value",
    [
        "env:SHOP_DATABASE_URL",
        "postgresql://reader@db.example.com/shop",
        "mysql://reader@db.example.com:3307/shop",
        {"url": "postgresql://reader@db.example.com/shop", "password": "env:SHOP_PW"},
        {"url": "env:SHOP_DATABASE_URL"},
    ],
)
def test_connections_that_keep_the_password_out_are_accepted(value: object) -> None:
    assert connection_problems("shop", value) == []


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("oracle://db/shop", "is not a database URL"),
        ("env:shop-url", "is not a valid environment variable name"),
        ({"url": "postgresql://r@h/db", "password": "hunter2"}, "must be env:"),
        ({"url": "postgresql://r@h/db", "pass": "env:X"}, "'pass' is not a connection setting"),
        (42, "should be a database URL"),
    ],
)
def test_connection_mistakes_are_explained(value: object, expected: str) -> None:
    assert expected in " ".join(connection_problems("shop", value))


@pytest.mark.parametrize(
    ("query", "problem"),
    [
        ("select * from orders", None),
        ("  WITH paid AS (select * from orders) SELECT * FROM paid;  ", None),
        ("-- recent\nselect * from orders", None),
        ("delete from orders", "only reads"),
        ("select 1; drop table orders", "single statement"),
        ("", "must be a SELECT"),
    ],
)
def test_a_query_must_be_one_select(query: str, problem: str | None) -> None:
    found = query_problem(query)
    assert (found is None) if problem is None else (problem in found)


def test_database_datasets_are_checked_before_anything_connects() -> None:
    config = {
        "connections": {"shop": "postgresql://reader@db.example.com/shop"},
        "datasets": {
            "orders": {"database": "shop", "table": "orders", "where": "total > 0", "limit": 10},
            "both": {"database": "shop", "table": "orders", "query": "select 1"},
            "neither": {"database": "shop"},
            "elsewhere": {"database": "warehouse", "table": "orders"},
            "count": {"database": "shop", "table": "orders", "limit": "lots"},
            "stray": {"source": "orders.csv", "where": "total > 0"},
        },
    }

    problems = check_rules(config)

    assert not [p for p in problems if p.startswith("orders:")]
    assert "both: needs a table or a query (one, not both)." in problems
    assert "neither: needs a table or a query (one, not both)." in problems
    assert "elsewhere: database 'warehouse' is not listed under connections." in problems
    assert any(p.startswith("count: limit must be a whole number") for p in problems)
    assert "stray: where only apply with database:." in problems


def test_the_website_says_databases_are_for_the_command_line() -> None:
    config = {"datasets": {"orders": {"database": "shop", "table": "orders"}}}

    problems = match_sources(config, ["orders.csv"])

    assert "only the command line" in problems[0]


def test_urls_are_shown_and_saved_without_their_password() -> None:
    assert url_without_password("postgresql://reader:s3cret@db:5432/shop?sslmode=require") == (
        "postgresql://reader@db:5432/shop?sslmode=require"
    )
    assert build_url("postgresql", "db.example.com", None, "my shop", "ann@corp") == (
        "postgresql://ann%40corp@db.example.com/my%20shop"
    )
    assert connection_name("postgresql://reader@db/shop_live") == "shop_live"
    assert connection_name("env:SHOP_DATABASE_URL") == "shop"


def test_the_password_comes_from_the_environment_or_is_asked_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SHOP_DATABASE_URL", "postgresql://reader:from-env@db/shop")
    monkeypatch.setenv("SHOP_PW", "from-var")
    asked: list[str] = []

    def ask(who: str) -> str:
        asked.append(who)
        return "typed"

    whole = resolve_connection("shop", "env:SHOP_DATABASE_URL", ask)
    split = resolve_connection(
        "shop", {"url": "postgresql://reader@db/shop", "password": "env:SHOP_PW"}, ask
    )
    prompted = resolve_connection("shop", "postgresql://reader@db.example.com/shop", ask)

    assert (whole.password, whole.url) == ("from-env", "postgresql://reader@db/shop")
    assert split.password == "from-var"
    assert prompted.password == "typed"
    assert asked == ["reader on db.example.com"]


def test_a_missing_environment_variable_says_which(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("NOT_SET_ANYWHERE", raising=False)

    with pytest.raises(DatabaseError, match="NOT_SET_ANYWHERE is not set"):
        resolve_connection("shop", "env:NOT_SET_ANYWHERE", None)


def test_errors_never_show_the_password() -> None:
    connection = Connection("shop", "postgresql://reader@db/shop", "p@ss word", "env:PW")

    assert scrub("auth failed for p@ss word (p%40ss%20word)", connection) == (
        "auth failed for *** (***)"
    )


def test_database_values_become_the_text_an_export_would_hold() -> None:
    from datetime import datetime
    from decimal import Decimal

    assert db_text(None) == ""
    assert db_text(Decimal("12.50")) == "12.50"
    assert db_text(Decimal("1E+2")) == "100"
    assert db_text(date(2026, 1, 5)) == "2026-01-05"
    assert db_text(datetime(2026, 1, 5)) == "2026-01-05 00:00:00"
    assert db_text({"town": "Mokena"}) == '{"town": "Mokena"}'
    assert db_text(b"\x00\x01") == "<2 bytes of binary data>"
    assert db_text(True) == "true"


# ---------- A shop database with five planted problems ----------
#
# customers: a bad email, a missing email, "active" spelled differently.
# orders: a negative total, and an order for customer 99, who doesn't exist.
# The foreign key is declared but wasn't enforced when that order went in
# (NOT VALID in PostgreSQL, checks off in MySQL, never in SQLite), which is
# how real databases end up with broken links despite their keys.

CUSTOMERS = [
    (1, "ann@example.com", "Active", date(2025, 1, 10), "Mokena"),
    (2, "bob@example.com", "Active", date(2025, 2, 11), "Frankfort"),
    (3, "cy@example", "Active", date(2025, 3, 12), "Mokena"),
    (4, "di@example.com", "active", date(2025, 4, 13), "Mokena"),
    (5, None, "Active", date(2025, 5, 14), "Frankfort"),
    (6, "ed@example.com", "Inactive", date(2025, 6, 15), "Mokena"),
    (7, "flo@example.com", "Active", date(2025, 7, 16), "Frankfort"),
    (8, "gus@example.com", "Inactive", date(2025, 8, 17), "Mokena"),
]
ORDERS = [
    (101, 1, "25.00", date(2025, 9, 1)),
    (102, 2, "40.50", date(2025, 9, 2)),
    (103, 4, "-5.00", date(2025, 9, 3)),
    (104, 99, "12.00", date(2025, 9, 4)),
    (105, 5, "8.25", date(2025, 9, 5)),
    (106, 6, "19.99", date(2025, 9, 6)),
    (107, 7, "3.50", date(2025, 9, 7)),
    (108, 8, "60.00", date(2025, 9, 8)),
    (109, 1, "14.00", date(2025, 9, 9)),
    (110, 2, "9.75", date(2025, 9, 10)),
]
PLANTED = {
    ("customers", "email_format", "id 3"),
    ("customers", "required_value", "id 5"),
    ("customers", "inconsistent_spelling", "id 4"),
    ("orders", "min_value", "id 103"),
    ("orders", "relationship_exists", "id 104"),
}


def seed(url: str) -> None:
    from sqlalchemy import text

    engine = create_engine(Connection("seed", url_without_password(url), password_of(url), ""))
    kind = engine.dialect.name
    inline_key = " REFERENCES customers(id)" if kind == "sqlite" else ""
    with no_key_log(), engine.begin() as db:
        db.execute(text("DROP TABLE IF EXISTS orders"))
        db.execute(text("DROP TABLE IF EXISTS customers"))
        db.execute(
            text(
                "CREATE TABLE customers (id INTEGER PRIMARY KEY, email VARCHAR(100), "
                "status VARCHAR(20), joined DATE, town VARCHAR(50))"
            )
        )
        db.execute(
            text(
                f"CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER{inline_key}, "
                "total DECIMAL(10, 2), placed DATE)"
            )
        )
        db.execute(
            text("INSERT INTO customers VALUES (:id, :email, :status, :joined, :town)"),
            [
                {"id": i, "email": e, "status": s, "joined": j.isoformat(), "town": t}
                for i, e, s, j, t in CUSTOMERS
            ],
        )
        db.execute(
            text("INSERT INTO orders VALUES (:id, :customer_id, :total, :placed)"),
            [
                {"id": i, "customer_id": c, "total": total, "placed": placed.isoformat()}
                for i, c, total, placed in ORDERS
            ],
        )
        key = "ADD CONSTRAINT orders_customer FOREIGN KEY (customer_id) REFERENCES customers(id)"
        if kind == "postgresql":
            db.execute(text(f"ALTER TABLE orders {key} NOT VALID"))
        elif kind in ("mysql", "mariadb"):
            db.execute(text("SET FOREIGN_KEY_CHECKS = 0"))
            db.execute(text(f"ALTER TABLE orders {key}"))
            db.execute(text("SET FOREIGN_KEY_CHECKS = 1"))
    engine.dispose()


def password_of(url: str) -> str | None:
    from urllib.parse import unquote, urlsplit

    password = urlsplit(url).password
    return unquote(password) if password else None


SERVERS = {
    "postgres": os.environ.get("GOODTOLOAD_TEST_POSTGRES_URL"),
    "mysql": os.environ.get("GOODTOLOAD_TEST_MYSQL_URL"),
}


@pytest.fixture(params=["sqlite", "postgres", "mysql"])
def shop(request: pytest.FixtureRequest, tmp_path: Path) -> str:
    """A database URL with the shop in it, password included (as CI's secret
    would be)."""
    pytest.importorskip("sqlalchemy")
    if request.param == "sqlite":
        url = f"sqlite:///{(tmp_path / 'shop.db').as_posix()}"
    else:
        url = SERVERS[request.param] or ""
        if not url:
            pytest.skip(f"GOODTOLOAD_TEST_{request.param.upper()}_URL is not set")
    seed(url)
    return url


def found(result) -> set[tuple[str, str, str | None]]:  # noqa: ANN001
    return {(i.dataset, i.rule, i.row_key) for i in result.issues}


def quiet() -> Console:
    lines: list[str] = []
    return Console(
        ask=lambda q: pytest.fail(f"asked {q!r}"),
        ask_secret=lambda who: pytest.fail("asked for a password"),
        say=lines.append,
        interactive=False,
        open_page=lambda url: None,
    )


def test_connect_suggests_checks_and_finds_the_planted_problems(
    shop: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("SHOP_URL", shop)
    console = quiet()
    rules = tmp_path / "shop-rules.yml"

    result = run_connect(
        target="env:SHOP_URL",
        tables="customers,orders",
        rules_path=rules,
        report_dir=tmp_path / "report",
        console=console,
    )

    assert found(result) == PLANTED
    saved = yaml.safe_load(rules.read_text(encoding="utf-8"))
    assert saved["connections"] == {"shop": {"url": "env:SHOP_URL"}}
    assert saved["datasets"]["orders"]["primary_key"] == "id"
    # The declared foreign key became a link check.
    assert saved["datasets"]["orders"]["relationships"] == [
        {"field": "customer_id", "references": {"dataset": "customers", "field": "id"}}
    ]
    assert (tmp_path / "report" / "audit-report.html").exists()

    # ...and the saved rules run again, unchanged, as goodtoload validate.
    assert found(run_config(saved, tmp_path)) == PLANTED


def test_connect_exits_1_when_its_report_says_failed(
    shop: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The command, not just the function: FAILED on screen means exit 1, the
    same as goodtoload validate, so a script cannot mistake it for success."""
    monkeypatch.setenv("SHOP_URL", shop)
    monkeypatch.setattr("sys.stdin.isatty", lambda: False)
    args = ["connect", "env:SHOP_URL", "--tables", "customers,orders", "--no-open"]
    args += ["--rules", str(tmp_path / "rules.yml"), "--report-dir", str(tmp_path / "report")]

    assert main(args) == 1
    assert "Status: FAILED" in capsys.readouterr().out


def test_connect_asks_what_it_needs_at_a_keyboard(shop: str, tmp_path: Path) -> None:
    """No URL given: it asks which database, where, and for the password
    (hidden), then which tables. The password is in no file it writes."""
    from urllib.parse import urlsplit

    if shop.startswith("sqlite"):
        pytest.skip("the questions build a PostgreSQL or MySQL URL")
    parts = urlsplit(shop)
    answers = iter(
        [
            "1" if parts.scheme.startswith("postgres") else "2",
            parts.hostname,
            str(parts.port),
            parts.path.lstrip("/"),
            parts.username,
            "orders",  # which tables
        ]
    )
    asked: list[str] = []
    lines: list[str] = []
    opened: list[str] = []
    console = Console(
        ask=lambda question: asked.append(question) or next(answers),
        ask_secret=lambda who: password_of(shop),
        say=lines.append,
        interactive=True,
        open_page=opened.append,
    )

    result = run_connect(
        report_dir=tmp_path / "report", rules_path=tmp_path / "rules.yml", console=console
    )

    assert asked[-1].startswith("Check which tables?")
    assert {(i.dataset, i.rule) for i in result.issues} == {("orders", "min_value")}
    assert opened == [(tmp_path / "report" / "audit-report.html").resolve().as_uri()]
    assert lines[0].startswith("GoodToLoad: checking the ")
    assert "Connected." in lines
    assert any(line.startswith("Found ") and "customers, orders" in line for line in lines)
    for written in [*lines, (tmp_path / "rules.yml").read_text(encoding="utf-8")]:
        assert password_of(shop) not in written


def test_links_into_a_partly_read_table_ask_the_database(
    shop: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Only customers 1 to 3 are read, yet only customer 99 is reported
    missing: the others are looked up in the whole table."""
    monkeypatch.setenv("SHOP_URL", shop)
    config = {
        "connections": {"shop": "env:SHOP_URL"},
        "datasets": {
            "customers": {"database": "shop", "table": "customers", "where": "id <= 3"},
            "orders": {
                "database": "shop",
                "table": "orders",
                "relationships": [
                    {"field": "customer_id", "references": {"dataset": "customers", "field": "id"}}
                ],
            },
        },
    }

    result = run_config(config, Path("."))

    assert found(result) == {("orders", "relationship_exists", "id 104")}
    assert result.rows_checked == 3 + 10


def test_a_limit_reads_the_first_rows_in_key_order(shop: str) -> None:
    database = Database(Connection("shop", url_without_password(shop), password_of(shop), ""))

    table, partial = database.read(table="orders", limit=4)

    assert [row[0] for row in table.rows] == ["101", "102", "103", "104"]
    assert partial
    assert table.read_as.endswith("the first 4 rows")


def test_a_query_is_a_dataset_too(shop: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SHOP_URL", shop)
    config = {
        "connections": {"shop": "env:SHOP_URL"},
        "datasets": {
            "big orders": {
                "database": "shop",
                "query": "SELECT id, total FROM orders WHERE total > 20 -- the big ones",
                "fields": {"total": {"type": "decimal", "min": 30}},
            }
        },
    }

    result = run_config(config, Path("."))

    assert result.rows_checked == 3
    assert [i.actual_value for i in result.issues] == ["25.00" if "sqlite" not in shop else "25"]


def test_everything_is_read_in_a_read_only_transaction(shop: str) -> None:
    from sqlalchemy import text

    database = Database(Connection("shop", url_without_password(shop), password_of(shop), ""))

    with pytest.raises(DatabaseError, match="read from"):
        with database.session() as session:
            session.execute(text("DELETE FROM orders"))

    # Nothing was deleted.
    table, _ = database.read(table="orders")
    assert len(table.rows) == len(ORDERS)


def test_a_wrong_password_is_explained_without_showing_it(shop: str) -> None:
    if shop.startswith("sqlite"):
        pytest.skip("SQLite files have no password")
    url = url_without_password(shop)

    with pytest.raises(DatabaseError) as error:
        Database(Connection("shop", url, "wrong-password-123", "env:SHOP_PW"))

    message = str(error.value)
    assert message.startswith("Could not connect to the ")
    assert "Check the user name and the password (from env:SHOP_PW)" in message
    assert "wrong-password-123" not in message


@pytest.mark.parametrize(
    ("url", "install"),
    [
        ("postgresql://reader@db.example.com/shop", "pip install 'goodtoload[postgres]'"),
        ("mysql://reader@db.example.com/shop", "pip install 'goodtoload[mysql]'"),
        ("sqlite:///shop.db", "pip install SQLAlchemy"),
    ],
)
def test_missing_packages_name_the_command_that_installs_them(
    url: str, install: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # As if SQLAlchemy were not installed: importing it fails.
    monkeypatch.setitem(sys.modules, "sqlalchemy", None)
    connection = Connection("shop", url, None, "")

    with pytest.raises(DatabaseError) as raised:
        create_engine(connection)

    assert str(raised.value).endswith(install)
    assert "None" not in str(raised.value)


@pytest.mark.parametrize(
    "driver_says",
    [
        # pg8000: the SSL error itself
        "[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: "
        "unable to get local issuer certificate (_ssl.c:1010)",
        # PyMySQL wraps it, and a wrong host name reads differently
        "Can't connect to MySQL server on 'db.example.com' ([SSL: CERTIFICATE_VERIFY_FAILED] "
        "certificate verify failed: Hostname mismatch, certificate is not valid for "
        "'db.example.com'. (_ssl.c:1010))",
    ],
)
def test_a_refused_certificate_is_explained_as_one(driver_says: str) -> None:
    connection = Connection("shop", "postgresql://reader@db.example.com/shop", None, "")

    message = str(friendly_error(OSError(driver_says), connection, connecting=True))

    assert "its certificate could not be checked" in message
    assert "sslmode=require" in message
    # The database answered, so the usual advice would send people the wrong way.
    assert "firewall" not in message


def test_validate_with_a_database_from_the_command_line(
    shop: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("SHOP_URL", shop)
    rules = tmp_path / "rules.yml"
    rules.write_text(
        yaml.safe_dump(
            {
                "connections": {"shop": "env:SHOP_URL"},
                "datasets": {
                    "orders": {
                        "database": "shop",
                        "table": "orders",
                        "fields": {"total": {"type": "decimal", "min": 0}},
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    code = main(["validate", "--config", str(rules)])

    out = capsys.readouterr().out
    assert code == 1
    assert "orders id 103 field 'total'" in out
    assert password_of(shop) is None or password_of(shop) not in out


def test_an_unreachable_database_is_a_clear_error_not_a_traceback(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    pytest.importorskip("sqlalchemy")
    pytest.importorskip("pg8000")
    rules = tmp_path / "rules.yml"
    rules.write_text(
        "connections:\n"
        "  shop: {url: 'postgresql://reader@127.0.0.1:1/shop', password: env:DG_TEST_PW}\n"
        "datasets:\n  orders: {database: shop, table: orders}\n",
        encoding="utf-8",
    )
    os.environ["DG_TEST_PW"] = "not-shown-anywhere"
    try:
        code = main(["validate", "--config", str(rules)])
    finally:
        del os.environ["DG_TEST_PW"]

    err = capsys.readouterr().err
    assert code == 2
    assert "GoodToLoad could not run: Could not connect to the PostgreSQL database" in err
    assert "Check the host, port and database name" in err
    assert "not-shown-anywhere" not in err


def test_rules_that_cant_run_are_listed_with_exit_code_2(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    rules = tmp_path / "rules.yml"
    rules.write_text(
        "connections:\n  shop: postgresql://reader:oops@db/shop\n"
        "datasets:\n  orders: {database: shop, table: orders}\n",
        encoding="utf-8",
    )

    code = main(["validate", "--config", str(rules)])

    err = capsys.readouterr().err
    assert code == 2
    assert "holds a password" in err
    assert "oops" not in err
