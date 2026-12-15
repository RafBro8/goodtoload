# GoodToLoad

[![GoodToLoad CI](https://github.com/RafBro8/goodtoload/actions/workflows/goodtoload-ci.yml/badge.svg)](https://github.com/RafBro8/goodtoload/actions/workflows/goodtoload-ci.yml)
![Python](https://img.shields.io/badge/python-3.11%2B-3776AB)
![Runs in the browser](https://img.shields.io/badge/runs_in-the_browser-0F766E)

**Catch bad data before it costs you.** GoodToLoad checks spreadsheets, data files and live databases
and tells you exactly which row and cell to fix: duplicate IDs, bad email addresses, impossible dates, negative
prices, misspelled categories, misaligned rows, and orders that don't add up.

**Try it: [goodtoload.com](https://goodtoload.com)**.

GoodToLoad was called DataGuard until December 2026. Its first release is on PyPI as
`dataguard-quality-auditor` 0.1.0; new releases are published as `goodtoload`.
Drop in a CSV, Excel, JSON or SQLite file, paste cells straight from a spreadsheet, or open one of
the two samples. It runs entirely in your browser, so your data is never uploaded anywhere.

![The results of checking a customer list: a verdict, a quality score, and the problems by type](https://raw.githubusercontent.com/RafBro8/goodtoload/main/docs/images/web-results.png)

## What it does

- **Reads the files people actually have.**
  - CSV separated by commas, semicolons, tabs or pipes, in UTF-8, Windows-1252 or Latin-1.
  - Excel workbooks (`.xlsx`), with every sheet checked as its own dataset.
  - JSON and JSON Lines, such as store exports and API dumps. A list of records becomes rows,
    nested fields become columns like `customer.town`, and a file holding several lists gives one
    dataset per list.
  - SQLite databases (`.db`, `.sqlite`), one dataset per table. The database's own declared keys
    become checks, so an order pointing at a customer who doesn't exist is caught.
  - Cells pasted straight from Excel or Google Sheets.
- **Picks the checks that fit your data.** A column that is almost all dates gets checked as dates,
  an ID column for duplicates, an email column for addresses that will bounce. A check only
  switches on when the data clearly calls for it, so a clean file comes back clean.
- **Shows each problem where it is.** Every finding names the file, row and column, says why it
  matters and how to fix it, and is marked in the data itself.
- **Lets you change the checks.** Adjust them column by column, or write rules that tie files
  together (every order's customer must exist; order totals must match their items). Save them
  as a rules file and run the same checks on next month's export.
- **Checks live databases too.** From the command line, PostgreSQL, MySQL and MariaDB:
  `goodtoload connect` asks for what it needs, picks the checks, and opens the report.
- **Fits into automation.** The same engine runs from the command line and in CI, with JSON and
  HTML reports and a quality gate that fails the build when the data isn't good enough.

| See the problems in the data | Change what gets checked |
| --- | --- |
| ![Problem cells marked in the data table](https://raw.githubusercontent.com/RafBro8/goodtoload/main/docs/images/web-data.png) | ![The column-by-column check editor](https://raw.githubusercontent.com/RafBro8/goodtoload/main/docs/images/web-rule-editor.png) |

## One engine, three places

GoodToLoad is a Python package (`src/goodtoload`). The website runs that same package in the
browser with [Pyodide](https://pyodide.org) (Python compiled to WebAssembly), inside a Web Worker
so the page never freezes. There's no server, so there's nothing to upload to: the file goes from
your disk into your browser's memory and nowhere else.

| | Where | Rules come from |
| --- | --- | --- |
| **Website** | `web/` (React, Vite, Tailwind, Pyodide) | Suggested from the data, edited on the page, or a rules file dropped in with the data |
| **Command line** | `goodtoload validate`, `goodtoload connect` | A YAML rules file, or suggested from a database's data |
| **CI** | GitHub Actions, Docker | A YAML rules file, with `--fail-under` as the gate |

A 100,000-row export (8 MB) takes about eight seconds in the browser.

## Command line

Install it from PyPI:

```bash
pip install "goodtoload[excel]"     # drop [excel] if you only check CSV
```

To run the sample below, clone the repository, which holds the sample data and rules:

```bash
git clone https://github.com/RafBro8/goodtoload.git
cd goodtoload
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e ".[excel]"                           # drop [excel] if you only check CSV
```

Check the sample store data, six linked files with sixteen planted problems:

```bash
goodtoload validate --config rules/ecommerce.yml
```

```text
GoodToLoad Quality Audit
Status: FAILED
Datasets checked: 6
Rows checked: 20
Issues found: 16
Quality score: 55.00%

Issues:
- [CRITICAL] customers row 5 field 'customer_id': Duplicate primary key 'CUST-003' also appears on row 4.
- [HIGH] customers row 4 field 'email': Field 'email' is required.
...
```

| Option | What it does |
| --- | --- |
| `--config PATH` | The rules file to run (required) |
| `--report-dir DIR` | Also write `audit-report.json` and `audit-report.html` there |
| `--fail-under N` | Exit 1 only if the quality score is below `N` |
| `--allow-issues` | Exit 0 even when problems are found, for generating reports |

**Exit codes.** Both `goodtoload validate` and `goodtoload connect` end with one of these, so a
script or a pipeline can act on the result:

| Code | Meaning |
| --- | --- |
| `0` | The check ran and the report says PASSED (or, with `validate --fail-under N`, the score is at least `N`; with `--allow-issues`, the check ran) |
| `1` | The check ran and the report says FAILED (with `--fail-under N`: the score is below `N`) |
| `2` | The check could not run at all: a mistake in the rules, a file it could not read, a database it could not reach |
| `130` | Stopped with Ctrl+C |

`connect` is the guided way to start. For a scheduled or CI check, run the rules file it saves with
`goodtoload validate`, which also takes `--fail-under` and `--allow-issues`.

**The quality score** is the share of rows with no problems: 80 means eight rows in ten are clean.
The sample scores 55 because its sixteen problems sit on nine of its twenty rows. A problem that
belongs to no single row, such as a missing column, counts as one bad row.

Committed sample reports: [HTML](https://github.com/RafBro8/goodtoload/blob/main/docs/sample-reports/failing-audit-report.html) ·
[JSON](https://github.com/RafBro8/goodtoload/blob/main/docs/sample-reports/failing-audit-report.json)

## Rules files

A rules file lists the datasets to check and what each must satisfy. The website writes one for
you: check a file, click **Download rules** on the **What we checked** tab, and keep it next to the
data. An example based on [`rules/ecommerce.yml`](https://github.com/RafBro8/goodtoload/blob/main/rules/ecommerce.yml):

```yaml
datasets:
  customers:
    source: data/customers.csv          # relative to the rules file's folder (to the project
                                         # root when the rules file lives in rules/)
    primary_key: customer_id             # filled in on every row, never repeated
    unique_rows: true                    # no row is an exact copy of another
    fields:
      email:
        required: true
        type: email
      status:
        allowed_values: [ACTIVE, INACTIVE]
      created_at:
        type: date
        format: "%m/%d/%Y"               # default %Y-%m-%d
        not_future: true

  orders:
    source: data/orders.xlsx
    sheet: Orders                        # for a workbook; the first sheet if left out
                                         # (table: picks a SQLite table, or a list in a JSON file)
    primary_key: order_id
    fields:
      order_total:
        type: decimal
        min: 0
    relationships:
      - field: customer_id               # every order's customer must exist
        references: { dataset: customers, field: customer_id }

  order_items:
    source: data/order_items.csv
    fields:
      quantity: { type: decimal, min: 1 }
      unit_price: { type: decimal, min: 0 }

reconciliation_rules:
  - name: order_total_matches_items
    dataset: orders
    key: order_id
    field: order_total
    equals_sum:
      dataset: order_items
      key: order_id
      expression: quantity * unit_price
```

| Field check | Means |
| --- | --- |
| `required: true` | Filled in on every row |
| `type: decimal` / `date` / `email` | Holds a number, a date, or an address shaped like one |
| `min: 0` | A number no lower than this |
| `format` | How dates are written: `%Y-%m-%d`, `%m/%d/%Y`, `%d/%m/%Y` or `%d.%m.%Y` |
| `not_future: true` | A date that can't be in the future |
| `allowed_values: [...]` | One of these values only |
| `consistent_case: true` | The same value always spelled the same way ("Active", not "active") |
| `trim: true` | No spaces before or after the value |

Datasets can also carry `required_columns`, `relationships` to other datasets, and `row_rules`
(a field must equal a value when another field matches); see `rules/ecommerce.yml`. A row rule can
also check a calculation on every row, with `+`, `-`, `*` or `/` between two columns:

```yaml
    row_rules:
      - name: total_is_quantity_times_price
        field: line_total
        calculation: quantity * unit_price   # equal to the cent
```

Every file is
also checked for rows that don't match its header and columns with no name or a repeated name,
whatever the rules say.

Rules are checked before anything runs. A misspelt check, a column that isn't in the file or a
source that wasn't provided comes back as a sentence saying what to fix.

## Live databases

From the command line, GoodToLoad checks PostgreSQL, MySQL and MariaDB databases directly. The
website can't: a browser can't open a database connection, and a server in between would have to
hold your password. To check a table on the website, export it to CSV, JSON or SQLite first.

```bash
pip install "goodtoload[postgres]"   # or [mysql]
goodtoload connect postgresql://reader@db.example.com/shop
```

Or with nothing installed but [uv](https://docs.astral.sh/uv/), which fetches Python and GoodToLoad
itself. The website's **Databases** section writes this command for your database:

```bash
uvx --from "goodtoload[postgres]" python -m goodtoload connect "postgresql://reader@db.example.com/shop"
```

`python -m goodtoload` is the same as `goodtoload`, for computers whose security policy only lets
approved programs run.

On Windows 11 with Smart App Control switched on, uv's own Python is blocked, because its builds
aren't signed. Use Python from [python.org](https://www.python.org/downloads/) (or
`winget install -e --id Python.Python.3.12`) instead, which is signed, and the `py` launcher it
comes with:

```powershell
py -m pip install --user "goodtoload[postgres]"
py -m goodtoload connect "postgresql://reader@db.example.com/shop"
```

```text
GoodToLoad: checking the PostgreSQL database "shop" on db.example.com as reader
Password for reader on db.example.com (hidden, Enter for none):
Connected.
Found 2 tables: customers, orders.
Check which tables? Press Enter for all, or type names with commas:
Read customers: 8 rows
Read orders: 10 rows

Issues found: 5
- [HIGH] customers id 3 field 'email': 'cy@example' doesn't look like an email address.
- [CRITICAL] orders id 104 field 'customer_id': Value '99' does not exist in customers.id.
...
Checks saved to shop-rules.yml.
Report saved to goodtoload-report/audit-report.html and opened in your browser.
Run the same check later with:
  goodtoload validate --config shop-rules.yml --report-dir goodtoload-report
```

Leave the URL out and `goodtoload connect` asks for the database, host, port, name and user one at a
time. It suggests checks from the data the same way the website does, and the database's own
primary and foreign keys become checks, so an order pointing at a customer who doesn't exist is
caught. The checks are saved as a rules file to edit and run again with `goodtoload validate`, by
hand or in CI.

In a rules file, databases are listed under `connections` and datasets name a table or a query:

```yaml
connections:
  shop: env:SHOP_DATABASE_URL            # the whole URL, from an environment variable
  # shop: { url: postgresql://reader@db.example.com/shop, password: env:SHOP_DB_PASSWORD }
  # shop: postgresql://reader@db.example.com/shop     (the password is asked for)

datasets:
  customers:
    database: shop
    table: customers                     # or schema.table
  orders:
    database: shop
    table: orders
    where: "placed >= current_date - 30" # only recent rows
    limit: 200000                        # at most this many rows (default 1,000,000)
    relationships:
      - field: customer_id
        references: { dataset: customers, field: id }
  big_spenders:
    database: shop
    query: "SELECT customer_id, sum(total) AS spent FROM orders GROUP BY customer_id"
```

How it stays safe:

- **No passwords in files.** A rules file whose URL holds a password is refused. The password comes
  from an environment variable (a CI secret) or is typed, hidden, and kept in memory only. It is
  removed from every error message.
- **Read-only.** Everything is read inside a read-only transaction, and a `query` must be a single
  `SELECT`. A database user with read-only rights is still the best protection: use one.
- **A time limit.** No query runs longer than five minutes.

How it reads:

- **In key order.** Tables are read in primary-key order, so "the first million rows" means the
  same rows each run, and problems name the record: `orders id 104`, not a row number.
- **Links into a cut-down table.** When a table is cut down by `where` or `limit`, a link into it
  that seems broken is looked up in the whole table before it's reported.
- **Memory.** Rows are held in memory while the checks run. A 300,000-row table takes about 13
  seconds with the database on the same machine, most of it reading.

## In CI

```yaml
- run: pip install "goodtoload[excel]"
- run: goodtoload validate --config rules/my-data.yml --report-dir reports --fail-under 95
```

A database in CI, with its URL kept as a repository secret:

```yaml
- run: goodtoload validate --config rules/shop-db.yml --fail-under 99
  env:
    SHOP_DATABASE_URL: ${{ secrets.SHOP_DATABASE_URL }}
```

Or with Docker, from a clone:

```bash
docker build -t goodtoload .
docker run --rm -v "$PWD/reports:/app/reports/latest" goodtoload
```

This repository's own workflow runs the Python tests and lint, both sample audits (the messy one
must stay above 20, the clean one at 100), the database tests against real PostgreSQL and MySQL
servers, the web app's unit tests and build, end-to-end tests of the website with the real engine
in Chromium, and a Docker build and smoke test.

## Development

```bash
pip install -e ".[dev]"
pytest                      # engine, loaders, suggested checks, rules files, CLI, reports,
                            # databases (on SQLite; set GOODTOLOAD_TEST_POSTGRES_URL and
                            # GOODTOLOAD_TEST_MYSQL_URL to run them on real servers too)
ruff check .

cd web
npm ci
npm run dev                 # http://localhost:5176
npm test                    # unit and component tests (Vitest)
npm run test:e2e            # the built site in Chromium, real Pyodide engine (Playwright)
```

`npm run dev` and `npm run build` first copy the engine, sample rules and sample data into
`web/public/engine/` (`web/scripts/sync-engine.mjs`), so the website and the command line always
run the same code. The website deploys to Vercel from `main` (`vercel.json`).

| Path | What's there |
| --- | --- |
| `src/goodtoload/engine.py` | The checks, the quality score, running a rules config |
| `src/goodtoload/loaders.py` | Reading CSV (any separator, any common encoding), Excel, JSON, JSON Lines and SQLite |
| `src/goodtoload/infer.py` | Suggesting checks for a file that arrives without rules |
| `src/goodtoload/rulesfile.py` | Checking a person's rules before they run, writing them as YAML |
| `src/goodtoload/reporting.py` | JSON and HTML reports |
| `src/goodtoload/databases.py` | Connecting to PostgreSQL and MySQL, read-only, and reading tables and queries |
| `src/goodtoload/connect.py` | `goodtoload connect`, the guided check of a database |
| `src/goodtoload/cli.py` | `goodtoload validate` and `goodtoload connect` |
| `web/src/engine/worker.ts` | Pyodide in a Web Worker, and the bridge to the engine |
| `web/e2e/` | End-to-end tests and the files they use |
| `rules/`, `data/` | The two sample scenarios |
| `docs/architecture.md` | How the pieces fit together |

## Licence

GoodToLoad is free to use, including at work, under the [Elastic License 2.0](https://github.com/RafBro8/goodtoload/blob/main/LICENSE). You may use it, change it and share it. You may not offer it to others as a hosted or managed service.

---

Designed and built by [Good Looking Digital](https://goodlookingdigital.com).
