# GoodToLoad architecture

One Python engine, run in three places: the command line, CI, and the website, where it runs
inside the visitor's browser. The command line can also read live databases. Everything that decides what is wrong with a file lives in
`src/goodtoload`, so all three always agree.

## The flow

```text
                               rules file (YAML) ──┐
files (CSV, Excel, JSON, SQLite) ── loaders ───┐   │
live databases (command line) ─── databases ───┼─> engine ─> audit result ─> terminal, JSON,
                                               │   ↑                         HTML, website
                                               └─> infer (suggested rules, when there are none)
```

1. **Load.** `loaders.py` turns each file into a header and rows of strings, whatever it was
   (CSV, Excel, JSON, JSON Lines or SQLite):
   any common separator and encoding for CSV, each non-empty sheet of a workbook. It notes rows
   whose cell count doesn't match the header and columns with no name or a repeated one.
   On the command line, `databases.py` does the same for a table or query in a live database.
2. **Decide the rules.** From a rules file; on the website also from the visitor's edits, or
   suggested by `infer.py`, which switches a check on only when the data clearly calls for it
   (typically 90% of a column's values agreeing, judged on up to 2,000 values spread through
   the file).
3. **Check the rules.** For rules a person wrote, `rulesfile.py` finds unknown checks, wrong
   types, missing files and columns that aren't there, and says so in words before anything runs.
4. **Run.** `engine.py` applies every check and returns an `AuditResult`: each problem with its
   file, row, column, value and severity.
5. **Report.** The same result becomes terminal output (`cli.py`), JSON and HTML
   (`reporting.py`), or the website's results screen.

## Components

| Component | Path | Responsibility |
| --- | --- | --- |
| Loaders | `src/goodtoload/loaders.py` | CSV in any common separator and encoding, Excel sheets, JSON record lists, SQLite tables and their declared keys, shape problems |
| Engine | `src/goodtoload/engine.py` | Every check, the quality score, running a rules config |
| Suggested rules | `src/goodtoload/infer.py` | Rules for a file that arrived without any |
| Rules files | `src/goodtoload/rulesfile.py` | Validating a person's rules, writing rules as YAML |
| Reporting | `src/goodtoload/reporting.py` | JSON and HTML reports |
| Databases | `src/goodtoload/databases.py` | Connections without stored passwords, read-only reads of tables and queries, declared keys, lookups for links into a cut-down table |
| Connect | `src/goodtoload/connect.py` | `goodtoload connect`: asks what it needs, suggests checks, runs them, saves the rules |
| CLI | `src/goodtoload/cli.py` | `goodtoload validate`, `goodtoload connect`, terminal output, exit codes |
| Website | `web/` | React, Vite and Tailwind; Pyodide in a Web Worker runs the engine |
| Engine bridge | `web/src/engine/worker.ts` | Starts Pyodide, stages files, calls the engine, posts progress |
| Engine sync | `web/scripts/sync-engine.mjs` | Copies `src/goodtoload`, `rules/` and `data/` into the website at build time |
| Sample data | `rules/`, `data/` | A messy and a clean six-file store |
| Tests | `tests/`, `web/src/**/__tests__`, `web/e2e/` | Engine, website components, and the website end to end with the real engine |
| CI | `.github/workflows/goodtoload-ci.yml` | Tests, lint, sample quality gates, website tests and build, Docker |

## The website runs the engine, it doesn't call it

There is no server. The website loads Pyodide (CPython compiled to WebAssembly) from its CDN,
writes the engine's Python files into Pyodide's in-memory file system, and calls it from a Web
Worker so the page stays responsive however long a check takes. A visitor's files are read by the
browser and written into that same in-memory file system; they never leave the computer.

Excel support (`openpyxl`) is fetched from PyPI the first time a workbook is checked, so visitors
who only have CSV files never download it.

## Live databases are command line only

A browser can't open a database connection, and a server in between would have to hold people's
database passwords, so the website never connects to one. `databases.py` imports SQLAlchemy only
when a rules file names a database. The website loads the module only for its checks of what a
rules file may say, and tells a visitor whose rules name a database to export the table instead.

On the command line, every read is a read-only transaction with a five-minute limit. Passwords
come from environment variables or a hidden prompt, never from the rules file, and are removed
from error messages. The drivers (pg8000, PyMySQL) are pure Python, so they install anywhere,
including machines whose security policy blocks compiled database drivers.

## Checks

Every file, whatever the rules: rows whose number of values doesn't match the header, and columns
with no name or a repeated name.

From the rules:

- required columns, ID columns (filled in and unique) and exact duplicate rows
- required values, numbers, minimums, dates in a given format, dates not in the future, email
  shape, allowed values, consistent spelling and stray spaces
- links between datasets (every order's customer exists)
- conditional row rules (a field must equal a value when another field matches)
- reconciliation across datasets (order totals equal the sum of their items; paid orders have a
  captured payment)

## Quality score and exit codes

The quality score is the share of rows with no problems. A problem that belongs to no single row,
such as a missing column, counts as one bad row.

- by default the CLI (`validate` and `connect` alike) exits `1` when there is any problem, and `2` when the check couldn't run
- `--allow-issues` exits `0` and still writes reports
- `--fail-under N` exits `1` only when the score is below `N`

The same tool can then serve a quick local check, a CI report and a strict gate.
