"""Checking tables in a live PostgreSQL or MySQL database.

Command line only. A browser can't open a database connection, and a server
in between would have to hold people's database passwords, so the website
asks for an export instead and this module is never loaded there.

A rules file names its databases under ``connections:`` and never holds a
password: either the whole URL comes from an environment variable
(``env:SHOP_DATABASE_URL``, what CI secrets provide), or the file holds a URL
without a password and the password comes from an environment variable or is
asked for, hidden, when someone runs the check at a keyboard.

Everything is read inside a read-only transaction with a time limit, so a
check can't change data or hold a production database busy for long, even
if a query in the rules file tries to.

SQLAlchemy and the drivers are optional installs, imported only when a
database is actually used, so file-only users never need them.
"""

from __future__ import annotations

import getpass
import json
import os
import re
import sys
import warnings
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from urllib.parse import quote, unquote, urlsplit

from goodtoload.loaders import DeclaredKeys, Table, cell_text, to_table

#: Rows read from one table or query unless the rules say otherwise. Enough
#: for a real check, and a ceiling on memory: every row is held while checks run.
DEFAULT_LIMIT = 1_000_000
#: Longest any one query may run, in seconds.
STATEMENT_TIMEOUT = 300
#: Values looked up per query when checking links into a cut-down table.
LOOKUP_BATCH = 500

#: URL scheme -> (SQLAlchemy driver, name for people, pip extra).
BACKENDS: dict[str, tuple[str, str, str | None]] = {
    "postgresql": ("postgresql+pg8000", "PostgreSQL", "postgres"),
    "postgres": ("postgresql+pg8000", "PostgreSQL", "postgres"),
    "mysql": ("mysql+pymysql", "MySQL", "mysql"),
    "mariadb": ("mariadb+pymysql", "MariaDB", "mysql"),
    # Not advertised: the same path for a local file, which keeps the tests
    # of everything above runnable without a database server.
    "sqlite": ("sqlite", "SQLite", None),
}
DEFAULT_PORTS = {"postgresql": 5432, "postgres": 5432, "mysql": 3306, "mariadb": 3306}

ENV_PREFIX = "env:"
ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


class DatabaseError(ValueError):
    """A database that couldn't be reached or read, said so a person can act on it."""


# ---------- What a rules file may say ----------


def connection_problems(name: str, value: object) -> list[str]:
    """Everything wrong with one entry under connections:, without connecting."""
    label = f"connections.{name}"
    if isinstance(value, str):
        if value.startswith(ENV_PREFIX):
            return env_problems(label, value)
        return url_problems(label, value)
    if isinstance(value, dict):
        problems = [
            f"{label}: '{key}' is not a connection setting. Use url and password."
            for key in sorted(set(value) - {"url", "password"})
        ]
        url = value.get("url")
        if not isinstance(url, str) or not url:
            problems.append(f"{label}: needs a url, such as postgresql://reader@db.example.com/shop.")
        elif url.startswith(ENV_PREFIX):
            problems.extend(env_problems(label, url))
        else:
            problems.extend(url_problems(label, url))
        if "password" in value:
            password = value["password"]
            if not isinstance(password, str) or not password.startswith(ENV_PREFIX):
                problems.append(
                    f"{label}: password must be env:VARIABLE_NAME. A password written into "
                    "the rules file would be readable by anyone who can read the file."
                )
            else:
                problems.extend(env_problems(label, password))
        return problems
    return [
        f"{label}: should be a database URL, env:VARIABLE_NAME, or url and password underneath it."
    ]


def env_problems(label: str, value: str) -> list[str]:
    variable = value[len(ENV_PREFIX) :]
    if ENV_NAME.match(variable):
        return []
    return [f"{label}: '{variable}' is not a valid environment variable name."]


def url_problems(label: str, url: str, allow_password: bool = False) -> list[str]:
    """allow_password is for a URL read from an environment variable, which
    is exactly where a password belongs."""
    parts = urlsplit(url)
    scheme = parts.scheme.split("+", 1)[0].lower()
    if "://" not in url or scheme not in BACKENDS:
        return [
            f"{label}: '{url_without_password(url)}' is not a database URL GoodToLoad can use. "
            "Start it with postgresql:// or mysql://."
        ]
    if parts.password and not allow_password:
        return [
            f"{label}: the URL holds a password. Keep it out of the rules file: use "
            "env:VARIABLE_NAME for the whole URL, or put password: env:VARIABLE_NAME "
            "underneath the url."
        ]
    return []


def query_problem(query: object) -> str | None:
    """A query must be one SELECT. The read-only transaction is the real
    guard; this catches the mistake early and says so plainly."""
    if not isinstance(query, str) or not query.strip():
        return "query must be a SELECT statement."
    text = strip_sql_comments(query).strip().rstrip(";").strip()
    if ";" in text:
        return "query must be a single statement, with no ; in the middle."
    if not re.match(r"(?is)^(select|with)\b", text):
        return "query must be a SELECT (or WITH ... SELECT). GoodToLoad only reads."
    return None


def strip_sql_comments(query: str) -> str:
    return re.sub(r"--[^\n]*|/\*.*?\*/", " ", query, flags=re.DOTALL)


def url_without_password(url: str) -> str:
    """The URL as it's safe to print, save or show in an error."""
    parts = urlsplit(url)
    if parts.password is None:
        return url
    userinfo, host = parts.netloc.rsplit("@", 1)
    user = userinfo.split(":", 1)[0]
    return url.replace(parts.netloc, f"{user}@{host}", 1)


def build_url(kind: str, host: str, port: int | None, database: str, user: str) -> str:
    """A URL from answers to questions, with every part safely quoted."""
    port_part = f":{port}" if port else ""
    return f"{kind}://{quote(user, safe='')}@{host}{port_part}/{quote(database, safe='')}"


# ---------- Connecting ----------


PasswordPrompt = Callable[[str], str | None]


def ask_password(who: str) -> str | None:
    """Ask at the keyboard, hidden. None when nobody is there to ask (CI)."""
    if not sys.stdin.isatty():
        return None
    return getpass.getpass(f"Password for {who} (hidden, Enter for none): ") or None


@dataclass
class Connection:
    """How to reach one database, resolved from the rules file and the
    environment. The password lives only here, in memory."""

    name: str
    url: str
    password: str | None
    #: Where the password would come from, for a hint when it's wrong.
    password_source: str

    @property
    def scheme(self) -> str:
        return urlsplit(self.url).scheme.split("+", 1)[0].lower()

    @property
    def kind(self) -> str:
        return BACKENDS[self.scheme][1]

    @property
    def who(self) -> str:
        """'reader on db.example.com', for the password prompt."""
        parts = urlsplit(self.url)
        user = unquote(parts.username) if parts.username else "the default user"
        return f"{user} on {parts.hostname}"

    @property
    def described(self) -> str:
        """'PostgreSQL database "shop" on db.example.com as reader'."""
        parts = urlsplit(self.url)
        if self.scheme == "sqlite":
            return f"SQLite database {self.url.split(':///', 1)[-1]}"
        database = unquote(parts.path.lstrip("/")) or "(default)"
        who = f" as {unquote(parts.username)}" if parts.username else ""
        return f'{self.kind} database "{database}" on {parts.hostname}{who}'


def resolve_connection(
    name: str, value: object, ask: PasswordPrompt | None = ask_password
) -> Connection:
    """Turn a connections: entry into a URL and password, reading environment
    variables and asking for the password when the file says nothing about it."""
    if problems := connection_problems(name, value):
        raise DatabaseError(problems[0])

    spec = value if isinstance(value, dict) else {"url": value}
    url = spec["url"]
    if url.startswith(ENV_PREFIX):
        # Only checked once it has been read; its password is welcome.
        url = read_env(name, url)
        if problems := url_problems(f"connections.{name} ({spec['url']})", url, True):
            raise DatabaseError(problems[0])

    password = urlsplit(url).password
    source = "the URL"
    if password is not None:
        password = unquote(password)
        url = url_without_password(url)
    elif "password" in spec:
        password = read_env(name, spec["password"])
        source = spec["password"]
    elif ask is not None and not url.startswith("sqlite:"):
        password = ask(Connection(name, url, None, "").who)
        source = "what you typed"
    return Connection(name=name, url=url, password=password, password_source=source)


def read_env(name: str, value: str) -> str:
    variable = value[len(ENV_PREFIX) :]
    found = os.environ.get(variable)
    if not found:
        raise DatabaseError(
            f"connections.{name}: the environment variable {variable} is not set. "
            f"Set it before running the check (in CI, as a secret)."
        )
    return found


class Database:
    """One open database: lists its tables, reads them, looks values up."""

    def __init__(self, connection: Connection) -> None:
        self.connection = connection
        self.engine = create_engine(connection)
        # Fail now, with a clear message, rather than on the first table.
        with self.session() as session:
            session.exec_driver_sql("SELECT 1")

    @classmethod
    def open(
        cls, name: str, value: object, ask: PasswordPrompt | None = ask_password
    ) -> Database:
        return cls(resolve_connection(name, value, ask))

    def session(self):  # noqa: ANN201 - a context manager over a SQLAlchemy Connection
        return ReadOnlySession(self)

    # ----- what's there -----

    def tables(self) -> list[str]:
        from sqlalchemy import inspect

        with self.session() as session:
            return sorted(inspect(session).get_table_names())

    def keys(self, table: str) -> DeclaredKeys:
        from sqlalchemy import inspect

        with self.session() as session:
            schema, name = self.find_table(session, table)
            inspector = inspect(session)
            primary = inspector.get_pk_constraint(name, schema=schema).get("constrained_columns")
            references = []
            for foreign in inspector.get_foreign_keys(name, schema=schema):
                columns = foreign.get("constrained_columns") or []
                others = foreign.get("referred_columns") or []
                if len(columns) == 1 and len(others) == 1:
                    other = foreign["referred_table"]
                    if foreign.get("referred_schema") and foreign["referred_schema"] != schema:
                        other = f"{foreign['referred_schema']}.{other}"
                    references.append((columns[0], other, others[0]))
        return DeclaredKeys(
            primary_key=primary[0] if primary and len(primary) == 1 else None,
            references=references,
        )

    def find_table(self, session: Any, table: str) -> tuple[str | None, str]:
        """(schema, name) for a table or view, accepting schema.name too."""
        from sqlalchemy import inspect

        inspector = inspect(session)
        if table in inspector.get_table_names() or table in inspector.get_view_names():
            return None, table
        if "." in table:
            schema, name = table.split(".", 1)
            try:
                if name in inspector.get_table_names(schema=schema) + inspector.get_view_names(
                    schema=schema
                ):
                    return schema, name
            except Exception:  # noqa: BLE001 - an unknown schema is just "not found"
                pass
        known = sorted(inspector.get_table_names())
        listed = ", ".join(known[:15]) + (", ..." if len(known) > 15 else "")
        raise DatabaseError(
            f"The {self.connection.described} has no table called '{table}'."
            + (f" Its tables are: {listed}." if known else "")
        )

    # ----- reading -----

    def read(
        self,
        table: str | None = None,
        query: str | None = None,
        where: str | None = None,
        limit: int | None = None,
    ) -> tuple[Table, bool]:
        """One table or query as rows of text, and whether it was cut down
        (by where or by the row limit), which matters for link checks."""
        from sqlalchemy import select, text

        limit = limit or DEFAULT_LIMIT
        with self.session() as session:
            if query is not None:
                body = strip_sql_comments(query).strip().rstrip(";")
                statement = text(f"SELECT * FROM ({body}) AS goodtoload_query LIMIT {limit + 1}")
                what = f"{self.connection.kind} query"
            else:
                assert table is not None
                reflected = self.reflect(session, table)
                statement = select(reflected)
                if where:
                    statement = statement.where(text(where))
                # In key order where there is a key, so "the first million
                # rows" and the row numbers in a report mean the same thing
                # from one run to the next.
                if reflected.primary_key.columns:
                    statement = statement.order_by(*reflected.primary_key.columns)
                statement = statement.limit(limit + 1)
                what = f"{self.connection.kind} table '{table}'" + (
                    f", rows where {where}" if where else ""
                )
            result = session.execute(statement)
            columns = list(result.keys())
            rows = [[db_text(value) for value in row] for row in result]

        truncated = len(rows) > limit
        if truncated:
            rows = rows[:limit]
            what += f", the first {limit:,} rows"
        return to_table([columns, *rows], read_as=what), truncated or bool(where)

    def reflect(self, session: Any, table: str):  # noqa: ANN201 - a SQLAlchemy Table
        from sqlalchemy import MetaData
        from sqlalchemy import Table as SqlTable
        from sqlalchemy.exc import SAWarning

        schema, name = self.find_table(session, table)
        with warnings.catch_warnings():
            # Column types SQLAlchemy doesn't know (PostGIS, enums...) still
            # read fine as text.
            warnings.simplefilter("ignore", SAWarning)
            return SqlTable(name, MetaData(), schema=schema, autoload_with=session)

    def existing(self, table: str, column: str, values: Iterable[str]) -> set[str]:
        """Which of these values are in table.column, reading only them.

        For link checks into a table that was only partly read: an order's
        customer may well exist outside the rows that were loaded.
        """
        from sqlalchemy import select

        with self.session() as session:
            reflected = self.reflect(session, table)
            if column not in reflected.c:
                return set()
            target = reflected.c[column]
            typed = typed_values(target.type, values)
            found: set[str] = set()
            keys = list(typed)
            for start in range(0, len(keys), LOOKUP_BATCH):
                batch = keys[start : start + LOOKUP_BATCH]
                for (value,) in session.execute(select(target).where(target.in_(batch))):
                    if value in typed:
                        found.add(typed[value])
        return found


class ReadOnlySession:
    """A connection in a read-only transaction with a time limit, rolled back
    when done. Errors come out as DatabaseError with the password removed."""

    def __init__(self, database: Database) -> None:
        self.database = database
        self.session: Any = None

    def __enter__(self):  # noqa: ANN204
        try:
            with no_key_log():
                self.session = self.database.engine.connect()
            make_read_only(self.session)
        except Exception as error:
            self.close()
            raise friendly_error(error, self.database.connection, connecting=True) from None
        return self.session

    def __exit__(self, kind, error, traceback) -> bool:  # noqa: ANN001
        self.close()
        if error is not None and not isinstance(error, DatabaseError | KeyboardInterrupt):
            if is_database_error(error):
                raise friendly_error(error, self.database.connection) from None
        return False

    def close(self) -> None:
        if self.session is not None:
            try:
                self.session.rollback()
                self.session.close()
            except Exception:  # noqa: BLE001 - closing a broken connection
                pass
            self.session = None


@contextmanager
def no_key_log() -> Iterator[None]:
    """Connect without SSLKEYLOGFILE.

    Python writes TLS keys to the file that variable names, a debugging aid.
    Some antivirus software (Norton) sets it machine-wide to a special pipe,
    and on Windows builds of Python whose OpenSSL can't write there, merely
    creating an SSL context then aborts the whole process. The drivers create
    one on every connection, even to try SSL, so leave the variable out while
    connecting. Nothing is lost: it only ever affects debugging.
    """
    saved = os.environ.pop("SSLKEYLOGFILE", None)
    try:
        yield
    finally:
        if saved is not None:
            os.environ["SSLKEYLOGFILE"] = saved


def make_read_only(session: Any) -> None:
    dialect = session.dialect.name
    if dialect == "postgresql":
        session.exec_driver_sql("SET TRANSACTION READ ONLY")
        session.exec_driver_sql(f"SET LOCAL statement_timeout = {STATEMENT_TIMEOUT * 1000}")
    elif dialect in ("mysql", "mariadb"):
        session.exec_driver_sql("SET SESSION TRANSACTION READ ONLY")
        for setting in (
            f"SET SESSION max_execution_time = {STATEMENT_TIMEOUT * 1000}",  # MySQL
            f"SET SESSION max_statement_time = {STATEMENT_TIMEOUT}",  # MariaDB
        ):
            try:
                session.exec_driver_sql(setting)
                break
            except Exception:  # noqa: BLE001 - the other server's spelling
                continue
    elif dialect == "sqlite":
        session.exec_driver_sql("PRAGMA query_only = ON")


def create_engine(connection: Connection):  # noqa: ANN201 - a SQLAlchemy Engine
    driver, kind, extra = BACKENDS[connection.scheme]
    # SQLite is built into Python, so it has no extra of its own: SQLAlchemy
    # is the only missing piece.
    install = f"pip install 'goodtoload[{extra}]'" if extra else "pip install SQLAlchemy"
    try:
        from sqlalchemy import create_engine as sqlalchemy_engine
        from sqlalchemy.engine import make_url
        from sqlalchemy.pool import NullPool
    except ImportError:
        raise DatabaseError(f"Connecting to {kind} needs a few more packages: {install}") from None

    scheme, rest = connection.url.split("://", 1)
    if "+" not in scheme:
        scheme = driver
    url = make_url(f"{scheme}://{rest}")
    if connection.password is not None:
        url = url.set(password=connection.password)

    query = dict(url.query)
    connect_args: dict[str, Any] = {}
    ssl_mode = next(
        (query.pop(key) for key in ("sslmode", "ssl-mode", "ssl_mode") if key in query), None
    )
    query.pop("channel_binding", None)  # Neon adds it; the driver negotiates on its own
    if ssl_mode:
        context = ssl_context(str(ssl_mode))
        if context is not None:
            connect_args["ssl_context" if url.get_backend_name() == "postgresql" else "ssl"] = (
                context
            )
    if url.get_backend_name() == "postgresql":
        connect_args["timeout"] = STATEMENT_TIMEOUT + 30
    elif url.get_backend_name() in ("mysql", "mariadb"):
        connect_args["connect_timeout"] = 15
    url = url.set(query=query)

    try:
        return sqlalchemy_engine(url, poolclass=NullPool, connect_args=connect_args)
    except ImportError:
        raise DatabaseError(f"Connecting to {kind} needs a few more packages: {install}") from None
    except Exception as error:  # noqa: BLE001 - a malformed URL, said plainly
        reason = scrub(str(error), connection)
        raise DatabaseError(
            f"connections.{connection.name}: the URL could not be used ({reason})."
        ) from None


def ssl_context(mode: str):  # noqa: ANN201 - an ssl.SSLContext or None
    """sslmode as people copy it from a hosting dashboard, for drivers that
    want an SSL context. require encrypts without checking the certificate,
    as libpq does; verify-ca and verify-full check it."""
    import ssl

    mode = mode.lower().replace("_", "-")
    if mode in ("disable", "disabled", "allow", "prefer", "preferred"):
        return None
    # What create_default_context does, minus reading SSLKEYLOGFILE (see no_key_log).
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_default_certs()
    if mode in ("require", "required"):
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    elif mode in ("verify-ca",):
        context.check_hostname = False
    return context


# ---------- Errors, said plainly ----------


def is_database_error(error: BaseException) -> bool:
    try:
        from sqlalchemy.exc import SQLAlchemyError
    except ImportError:  # pragma: no cover
        return False
    return isinstance(error, SQLAlchemyError | OSError)


def friendly_error(
    error: BaseException, connection: Connection, connecting: bool = False
) -> DatabaseError:
    if isinstance(error, DatabaseError):
        return error
    message = scrub(driver_message(error), connection)
    lowered = message.lower()
    if connecting and re.search(r"password|access denied|authentication|28p01|28000", lowered):
        hint = (
            f" Check the user name and the password (from {connection.password_source}). "
            f"To read the password from an environment variable instead, put "
            f"password: env:VARIABLE_NAME under connections.{connection.name}."
        )
    elif connecting and "certificate verify failed" in lowered:
        # sslmode=verify-full or ssl-mode=VERIFY_IDENTITY, and the server's
        # certificate failed. The database was reached, so the usual "check
        # the host and firewall" would send people the wrong way.
        hint = (
            " The connection reached the database, but its certificate could not be "
            "checked: it was not issued by an authority this computer trusts, or not "
            "for this host name. Some hosts sign their own certificates; if yours "
            "does, add its certificate authority to this computer's trusted ones. "
            "Or use sslmode=require (ssl-mode=REQUIRED for MySQL), which stays "
            "encrypted without the check."
        )
    elif connecting:
        hint = (
            " Check the host, port and database name, and that this computer can reach "
            "the database (a firewall or an allow-list of addresses often blocks it)."
        )
    else:
        hint = ""
    verb = "connect to" if connecting else "read from"
    return DatabaseError(f"Could not {verb} the {connection.described}: {message}.{hint}")


def driver_message(error: BaseException) -> str:
    """The database's own words, without SQLAlchemy's wrapping or the SQL."""
    original = getattr(error, "orig", None) or error
    args = getattr(original, "args", ())
    if args and isinstance(args[0], dict) and "M" in args[0]:  # pg8000
        message = str(args[0]["M"])
    elif len(args) >= 2 and isinstance(args[0], int):  # PyMySQL: (code, message)
        message = str(args[1])
    else:
        message = str(original)
    message = message.split("\n", 1)[0].split("(Background on this error", 1)[0]
    return message.strip().rstrip(".") or type(original).__name__


def scrub(text: str, connection: Connection) -> str:
    """Remove the password from anything about to be printed."""
    if connection.password:
        for form in {connection.password, quote(connection.password, safe="")}:
            text = text.replace(form, "***")
    return text


# ---------- Values ----------


def db_text(value: object) -> str:
    """A database value as the text the checks work on, the way an export
    would have written it."""
    if value is None:
        return ""
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, bytes | bytearray | memoryview):
        return f"<{len(bytes(value))} bytes of binary data>"
    if isinstance(value, dict | list):
        return json.dumps(value, ensure_ascii=False, default=str)
    if isinstance(value, datetime):
        # Always with the time, unlike a spreadsheet cell: a timestamp column
        # where most values happen to fall on midnight is still timestamps.
        return value.isoformat(sep=" ")
    if isinstance(value, time | timedelta):
        return str(value)
    return cell_text(value)


def typed_values(column_type: Any, values: Iterable[str]) -> dict[object, str]:
    """Each text value as the column's own type, to look it up by. A value
    that can't be that type can't be in the column, so it's left out."""
    try:
        python_type = column_type.python_type
    except NotImplementedError:
        python_type = str
    converted: dict[object, str] = {}
    for value in values:
        try:
            converted[as_type(python_type, value)] = value
        except (ValueError, ArithmeticError, KeyError):
            continue
    return converted


def as_type(python_type: type, value: str) -> object:
    if python_type is bool:
        return {"true": True, "false": False, "1": True, "0": False}[value.lower()]
    if python_type in (int, float, Decimal):
        return python_type(value)
    if python_type is datetime:
        return datetime.fromisoformat(value)
    if python_type is date:
        return date.fromisoformat(value)
    return value


# ---------- Datasets from databases ----------


def load_database_datasets(
    connections: dict[str, Any],
    datasets: dict[str, dict[str, Any]],
    ask: PasswordPrompt | None = ask_password,
    opened: dict[str, Database] | None = None,
) -> dict[str, Any]:
    """Read every dataset that names a database, opening each database once
    (and asking for each password once). opened passes in databases that are
    already open."""
    databases: dict[str, Database] = dict(opened or {})
    loaded = {}
    for name, config in datasets.items():
        connection_name = config["database"]
        if connection_name not in databases:
            if connection_name not in connections:
                raise DatabaseError(
                    f"{name}: database '{connection_name}' is not listed under connections."
                )
            databases[connection_name] = Database.open(
                connection_name, connections[connection_name], ask
            )
        loaded[name] = load_from(databases[connection_name], name, config)
    return loaded


def load_from(database: Database, name: str, config: dict[str, Any]) -> Any:
    """One dataset: a table (all of it, or the rows matching where) or a query."""
    from goodtoload.engine import LoadedDataset

    table_name = config.get("table")
    table, partial = database.read(
        table=table_name,
        query=config.get("query"),
        where=config.get("where"),
        limit=config.get("limit"),
    )
    key_column = config.get("primary_key")
    if table_name is not None and not key_column:
        key_column = database.keys(table_name).primary_key

    def lookup(column: str, values: Iterable[str]) -> set[str]:
        assert table_name is not None
        return database.existing(table_name, column, values)

    return LoadedDataset(
        name=name,
        rows=[dict(zip(table.columns, row, strict=True)) for row in table.rows],
        columns=table.columns,
        read_as=table.read_as,
        header_notes=table.header_notes,
        key_column=key_column if key_column in table.columns else None,
        lookup=lookup if partial and table_name is not None else None,
    )

