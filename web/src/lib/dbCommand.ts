/**
 * The commands that check a live database from the visitor's own computer.
 *
 * A browser can't connect to a database, so the website writes the command
 * instead: the visitor fills in where the database is (never the password),
 * copies one line, and goodtoload connect does the rest on their machine. This
 * only builds text. Nothing typed here is sent anywhere.
 */

export type DbKind = "postgresql" | "mysql";
export type Os = "windows" | "unix";

export interface DbForm {
  kind: DbKind;
  host: string;
  port: string;
  database: string;
  user: string;
  /** Comma-separated; empty means "ask, or check them all". */
  tables: string;
  /** Hosted databases (Supabase, Neon, RDS, PlanetScale) usually insist on it. */
  ssl: boolean;
  /**
   * Also check the server's certificate, so nobody can quietly answer in the
   * database's place. Only means anything with ssl on. Checked against the
   * authorities the visitor's own computer already trusts.
   */
  verify: boolean;
}

// Each database spells the two levels its own way: encrypted only, or
// encrypted with the certificate checked against the server's name.
export const DB_KINDS: Record<DbKind, { label: string; port: number; extra: string; sslQuery: string; verifyQuery: string }> = {
  postgresql: { label: "PostgreSQL", port: 5432, extra: "postgres", sslQuery: "sslmode=require", verifyQuery: "sslmode=verify-full" },
  mysql: { label: "MySQL, MariaDB", port: 3306, extra: "mysql", sslQuery: "ssl-mode=REQUIRED", verifyQuery: "ssl-mode=VERIFY_IDENTITY" },
};

/** What is fetched from PyPI: GoodToLoad with the right database driver. */
export const packageSpec = (kind: DbKind) => `goodtoload[${DB_KINDS[kind].extra}]`;

/** Mac and Linux: uv fetches Python and GoodToLoad in one go. */
export const INSTALL_UV = "curl -LsSf https://astral.sh/uv/install.sh | sh";

/**
 * Windows: Python from python.org, through winget. Not uv, because uv's own
 * Python builds aren't signed, and Windows 11's Smart App Control blocks
 * unsigned programs outright; python.org's are signed, so they run.
 */
export const INSTALL_PYTHON = "winget install -e --id Python.Python.3.12";

/** Windows: GoodToLoad itself, once, into the user's own Python folder. */
export const installCommand = (kind: DbKind) => `py -m pip install --user "${packageSpec(kind)}"`;

/** How GoodToLoad is started: through uvx on Mac and Linux, py on Windows. */
const run = (kind: DbKind, os: Os) =>
  // python -m rather than the goodtoload program: some company laptops only
  // let approved programs run, and python is approved where a freshly
  // installed goodtoload.exe isn't.
  os === "windows" ? "py -m goodtoload" : `uvx --from "${packageSpec(kind)}" python -m goodtoload`;

// What each box may hold. Anything else could break the command's quoting,
// so it's flagged rather than silently changed.
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const TABLE = /^[A-Za-z_][\w$]*(\.[A-Za-z_][\w$]*)?$/;

export interface DbProblems {
  host?: string;
  port?: string;
  database?: string;
  user?: string;
  tables?: string;
}

export function formProblems(form: DbForm): DbProblems {
  const problems: DbProblems = {};
  const host = form.host.trim();
  if (host && !HOST.test(host)) problems.host = "Just the server name or address, like db.example.com, without https:// or a slash.";
  const port = form.port.trim();
  if (port && !(/^\d+$/.test(port) && Number(port) > 0 && Number(port) < 65536)) problems.port = "A number, like 5432.";
  if (form.database.includes("://")) problems.database = "Just the database's name, like shop.";
  if (form.user.includes("@") && form.user.includes(":")) problems.user = "Just the user name. The password is asked for when the command runs.";
  const bad = tableList(form.tables).filter((t) => !TABLE.test(t));
  if (bad.length) problems.tables = `${bad.join(", ")} ${bad.length === 1 ? "is not a table name" : "are not table names"}. Use names like orders or sales.orders.`;
  return problems;
}

export const tableList = (tables: string) =>
  tables
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

/** Enough is filled in to write a command that can connect. */
export const isComplete = (form: DbForm) =>
  Boolean(form.host.trim() && form.database.trim() && form.user.trim()) && Object.keys(formProblems(form)).length === 0;

/**
 * postgresql://reader@db.example.com/shop, as goodtoload connect reads it:
 * user and database name escaped, the port only when it isn't the usual one.
 */
export function databaseUrl(form: DbForm): string {
  const kind = DB_KINDS[form.kind];
  const port = form.port.trim() && Number(form.port) !== kind.port ? `:${Number(form.port)}` : "";
  const user = encodeURIComponent(form.user.trim() || "user");
  const database = encodeURIComponent(form.database.trim() || "database");
  const query = form.ssl ? `?${form.verify ? kind.verifyQuery : kind.sslQuery}` : "";
  return `${form.kind}://${user}@${form.host.trim() || "host"}${port}/${database}${query}`;
}

/** The one line to paste that connects and checks. */
export function connectCommand(form: DbForm, os: Os = "unix"): string {
  const tables = tableList(form.tables);
  const parts = [run(form.kind, os), "connect", `"${databaseUrl(form)}"`];
  if (tables.length) parts.push("--tables", tables.join(","));
  return parts.join(" ");
}

/** The same check again later, from the rules file the first run saved. */
export function againCommand(form: DbForm, os: Os = "unix"): string {
  const name = (form.database.trim() || "database").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "").toLowerCase() || "database";
  return `${run(form.kind, os)} validate --config ${name}-rules.yml`;
}
