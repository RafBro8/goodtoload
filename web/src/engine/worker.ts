/// <reference lib="webworker" />
/**
 * Runs GoodToLoad's own Python engine in the browser, via Pyodide (Python
 * compiled to WebAssembly), in a worker so the page never freezes while
 * Python starts or an audit runs. Nothing is sent to a server: the files
 * being checked stay on the visitor's computer.
 */
import type { FileData, WorkerRequest, WorkerResponse } from "./protocol";

const PYODIDE_VERSION = "0.29.5";
const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;
const ENGINE_URL = new URL(`${import.meta.env.BASE_URL}engine/`, self.location.origin);
/** Excel support, fetched the first time somebody drops a workbook. Pinned. */
const OPENPYXL = "openpyxl==3.1.5";
/** Where a visitor's files go, in the worker's own in-memory file system. */
const UPLOADS = "/work";

interface Pyodide {
  loadPackage(name: string): Promise<void>;
  runPython(code: string): unknown;
  runPythonAsync(code: string): Promise<unknown>;
  globals: { get(name: string): (...args: unknown[]) => string };
  FS: { mkdirTree(path: string): void; writeFile(path: string, data: string | Uint8Array): void };
}

// The bridge between JavaScript and the engine. Both entry points hand back
// the report, the engine's own HTML report, and every dataset's rows as read
// (so the UI can show the data with the problem cells marked).
const BRIDGE = `
import json, shutil, sys
from pathlib import Path
sys.path.insert(0, "/app")
from goodtoload.engine import config_base_dir, load_config, load_dataset, run_config
from goodtoload.loaders import UnsupportedFileError
from goodtoload.reporting import SAMPLE_DESCRIPTION, render_html_report, to_report_dict

UPLOAD_DESCRIPTION = (
    "GoodToLoad checked these files using checks chosen from the data itself: the shape of "
    "each file, duplicates, IDs, email addresses, dates, numbers and spelling."
)

def count_checks(config):
    checks = len(config.get("reconciliation_rules", []))
    for cfg in config.get("datasets", {}).values():
        checks += len(cfg.get("required_columns", [])) + (1 if cfg.get("primary_key") else 0)
        checks += 1 if cfg.get("unique_rows") else 0
        checks += sum(len([k for k in rules if k != "format"]) for rules in (cfg.get("fields") or {}).values())
        checks += len(cfg.get("relationships", [])) + len(cfg.get("row_rules", []))
    return checks

def describe(config, base, result, description=None, ask=False):
    """The outcome the page shows. With ask, also the questions about checks
    the rules leave out (see infer.open_questions), for a visitor's own files."""
    datasets, loaded = {}, {}
    for name, cfg in config.get("datasets", {}).items():
        data = load_dataset(name, base / cfg["source"], cfg.get("sheet"), cfg.get("table"))
        loaded[name] = data
        datasets[name] = {
            "source": cfg["source"],
            "sheet": cfg.get("sheet"),
            "table": cfg.get("table"),
            "readAs": data.read_as,
            "columns": data.columns,
            "rows": [[row.get(c, "") for c in data.columns] for row in data.rows],
        }
    out = {
        "report": to_report_dict(result),
        "html": render_html_report(result, description) if description else render_html_report(result),
        "datasets": datasets,
        "checkCount": count_checks(config),
    }
    if ask:
        from goodtoload.infer import open_questions
        out["questions"] = [
            {"id": q["id"], "dataset": q["dataset"], "column": q["column"], "question": q["question"],
             "notChecked": q["not_checked"], "patch": q["patch"]}
            for q in open_questions(config, loaded)
        ]
    return json.dumps(out)

def audit(rules_path, rules_text=None):
    """Runs a sample: with its own rules file, or with the visitor's edit of
    it ("try breaking a rule"). Edited rules are checked first, the same way
    a visitor's rules for their own files are."""
    from goodtoload.rulesfile import RulesError, check_rules, dump_rules, parse_rules
    path = Path(rules_path)
    base = config_base_dir(path)
    try:
        if rules_text is None:
            config, origin = load_config(path), "sample"
            yaml_text = path.read_text(encoding="utf-8")  # as written, comments and all
        else:
            config, origin = parse_rules(rules_text), "sample-edited"
            problems = check_rules(config)
            if not problems:
                missing = [
                    f"{name}: the sample has no file called {cfg['source']}."
                    for name, cfg in config["datasets"].items()
                    if not (base / cfg["source"]).is_file()
                ]
                problems = missing or check_rules(config, {
                    name: load_dataset(name, base / cfg["source"], cfg.get("sheet"), cfg.get("table")).columns
                    for name, cfg in config["datasets"].items()
                })
            if problems:
                raise RulesError(problems)
            # Rules typed in the YAML view keep the visitor's own wording;
            # rules from the column form arrive as JSON and are written out.
            yaml_text = dump_rules(config) if rules_text.lstrip().startswith("{") else rules_text
        out = json.loads(describe(config, base, run_config(config, base), SAMPLE_DESCRIPTION))
        out.update({"rules": config, "rulesYaml": yaml_text, "rulesOrigin": origin})
        return json.dumps(out)
    except RulesError as error:
        return json.dumps({"ruleErrors": error.problems})

def say(text):
    """A progress line for the running panel, posted while Python keeps working."""
    import js
    js.postMessage(js.JSON.parse(json.dumps({"type": "phase", "text": text})))

def audit_files(folder, names_json, rules_text=None):
    """Checks the visitor's files. The rules come from, in order: what they
    edited on the page, a rules file they dropped in with the data, or the
    engine's suggestions."""
    from goodtoload.infer import suggest_config
    from goodtoload.rulesfile import RulesError, check_rules, dump_rules, match_sources, parse_rules
    base = Path(folder)
    names = json.loads(names_json)
    rules_files = [n for n in names if n.lower().endswith((".yml", ".yaml"))]
    data_files = [n for n in names if n not in rules_files]
    try:
        if rules_text is not None:
            config, origin = parse_rules(rules_text), "custom"
        elif rules_files:
            config, origin = parse_rules((base / rules_files[0]).read_text(encoding="utf-8-sig")), "file"
        else:
            say("Reading your files and choosing the checks that fit them")
            config, origin = suggest_config([base / n for n in data_files], base), "suggested"

        if origin != "suggested":
            problems = check_rules(config) or match_sources(config, data_files)
            if not problems:
                columns = {
                    name: load_dataset(name, base / cfg["source"], cfg.get("sheet"), cfg.get("table")).columns
                    for name, cfg in config["datasets"].items()
                }
                problems = check_rules(config, columns)
            if problems:
                raise RulesError(problems)

        say("Checking every row")
        result = run_config(config, base)
        say(f"Found {len(result.issues):,} {'problem' if len(result.issues) == 1 else 'problems'} in {result.rows_checked:,} rows. Preparing the results")
        out = json.loads(describe(config, base, result, UPLOAD_DESCRIPTION, ask=origin in ("suggested", "custom")))
        out.update({"rules": config, "rulesYaml": dump_rules(config), "rulesOrigin": origin})
        return json.dumps(out)
    except RulesError as error:
        return json.dumps({"ruleErrors": error.problems})
    except UnsupportedFileError as error:
        return json.dumps({"error": str(error)})
    except Exception as error:  # the visitor's data, not the engine, is the likely cause
        return json.dumps({"error": f"This file could not be checked ({type(error).__name__}: {error})."})

def clear_uploads():
    shutil.rmtree("${UPLOADS}", ignore_errors=True)
`;

const post = (msg: WorkerResponse) => self.postMessage(msg);

/** A problem with the visitor's file, as opposed to the engine. */
class FileProblem extends Error {}

/** Rules that can't run, each reason in plain words. */
class RulesProblem extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join("; "));
    this.problems = problems;
  }
}

let booting: Promise<Pyodide> | null = null;
let excel: Promise<void> | null = null;

async function boot(): Promise<Pyodide> {
  post({ type: "progress", step: "python" });
  const { loadPyodide } = (await import(/* @vite-ignore */ `${PYODIDE_URL}pyodide.mjs`)) as {
    loadPyodide: (opts: { indexURL: string }) => Promise<Pyodide>;
  };
  const py = await loadPyodide({ indexURL: PYODIDE_URL });

  post({ type: "progress", step: "packages" });
  await py.loadPackage("pyyaml");

  post({ type: "progress", step: "engine" });
  const manifest = (await (await fetch(new URL("manifest.json", ENGINE_URL))).json()) as { files: string[] };
  await Promise.all(
    manifest.files.map(async (file) => {
      const text = await (await fetch(new URL(file, ENGINE_URL))).text();
      py.FS.mkdirTree(`/app/${file.split("/").slice(0, -1).join("/")}`);
      py.FS.writeFile(`/app/${file}`, text);
    }),
  );
  py.runPython(BRIDGE);

  post({ type: "progress", step: "ready" });
  return py;
}

/** Fetches openpyxl once, the first time a workbook is checked. */
function ensureExcel(py: Pyodide): Promise<void> {
  excel ??= (async () => {
    await py.loadPackage("micropip");
    await py.runPythonAsync(`import micropip\nawait micropip.install("${OPENPYXL}")`);
  })().catch((err: unknown) => {
    excel = null;
    throw new FileProblem(
      `Excel support could not be loaded (${err instanceof Error ? err.message.split("\n").at(-1) : String(err)}). ` +
        "Check your connection, or save the sheet as CSV and try that.",
    );
  });
  return excel;
}

let sqlite: Promise<void> | null = null;

/** Loads Python's SQLite module (Pyodide ships it separately) the first time a database is checked. */
function ensureSqlite(py: Pyodide): Promise<void> {
  sqlite ??= py.loadPackage("sqlite3").catch((err: unknown) => {
    sqlite = null;
    throw new FileProblem(
      `SQLite support could not be loaded (${err instanceof Error ? err.message.split("\n").at(-1) : String(err)}). ` +
        "Check your connection and try again.",
    );
  });
  return sqlite;
}

/** Writes the files into the worker's memory under safe, distinct names. */
function stage(py: Pyodide, files: FileData[]): string[] {
  py.globals.get("clear_uploads")();
  py.FS.mkdirTree(UPLOADS);
  const names: string[] = [];
  for (const file of files) {
    const base = file.name.replace(/[\\/:*?"<>|]/g, "_").trim() || "file.csv";
    let name = base;
    for (let n = 2; names.includes(name); n++) name = base.replace(/(\.[^.]*)?$/, ` (${n})$1`);
    py.FS.writeFile(`${UPLOADS}/${name}`, new Uint8Array(file.data));
    names.push(name);
  }
  return names;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  const id = msg.type === "init" ? undefined : msg.id;
  try {
    booting ??= boot();
    const py = await booting;
    if (msg.type === "init") return;

    const started = performance.now();
    let out: Record<string, unknown>;
    if (msg.type === "run") {
      out = JSON.parse(py.globals.get("audit")(`/app/${msg.rules}`, msg.rulesText));
      if (Array.isArray(out.ruleErrors)) throw new RulesProblem(out.ruleErrors as string[]);
    } else {
      if (msg.files.some((f) => /\.xls[xm]$/i.test(f.name))) await ensureExcel(py);
      if (msg.files.some((f) => /\.(db|sqlite3?)$/i.test(f.name))) await ensureSqlite(py);
      const names = stage(py, msg.files);
      out = JSON.parse(py.globals.get("audit_files")(UPLOADS, JSON.stringify(names), msg.rules));
      if (typeof out.error === "string") throw new FileProblem(out.error);
      if (Array.isArray(out.ruleErrors)) throw new RulesProblem(out.ruleErrors as string[]);
    }
    post({ type: "result", id: msg.id, outcome: { ...(out as object), durationMs: Math.round(performance.now() - started) } as never });
  } catch (err) {
    if (err instanceof RulesProblem) {
      post({ type: "error", id, message: err.message, kind: "rules", problems: err.problems });
      return;
    }
    if (err instanceof FileProblem) {
      post({ type: "error", id, message: err.message, kind: "file" });
      return;
    }
    booting = null; // let the next request try again from scratch
    post({ type: "error", id, message: err instanceof Error ? err.message : String(err), kind: "engine" });
  }
};
