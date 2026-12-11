import { useId, useLayoutEffect, useState, type ReactNode } from "react";
import { Check, Copy, Database, FileCheck2, KeyRound, ShieldCheck } from "lucide-react";
import {
  DB_KINDS,
  INSTALL_PYTHON,
  INSTALL_UV,
  againCommand,
  connectCommand,
  formProblems,
  installCommand,
  isComplete,
  type DbForm,
  type DbKind,
  type Os,
} from "../lib/dbCommand";
import { Card } from "./ui";

const EMPTY: DbForm = { kind: "postgresql", host: "", port: "", database: "", user: "", tables: "", ssl: false, verify: false };

const PROMISES: { icon: typeof KeyRound; title: string; text: string }[] = [
  {
    icon: KeyRound,
    title: "No password on this page",
    text: "The command asks for it on your computer, hidden as you type. It is never saved, not even in the checks it writes.",
  },
  {
    icon: ShieldCheck,
    title: "Read only",
    text: "Every read happens in a read-only transaction, so a check cannot change your data. Connect as a read-only user to be doubly sure.",
  },
  {
    icon: FileCheck2,
    title: "Checks you keep",
    text: "It picks checks from your data, opens the report in your browser, and saves the checks to run again, by hand or every night in CI.",
  },
];

/** A real report, written by goodtoload connect against a made-up bakery's database. */
const EXAMPLE_REPORT = "/examples/database-check.html";

/** What a run looks like, so the visitor knows what they're about to see. */
const TERMINAL = [
  { text: 'GoodToLoad: checking the PostgreSQL database "shop" on db.example.com as reader' },
  { text: "Password for reader on db.example.com (hidden, Enter for none): ", dim: true },
  { text: "Connected." },
  { text: "Found 2 tables: customers, orders." },
  { text: "Read customers: 1,204 rows" },
  { text: "Read orders: 18,377 rows" },
  { text: "" },
  { text: "Issues found: 5", strong: true },
  { text: "Quality score: 99.97%", strong: true },
  { text: "- customers id 3 field 'email': 'cy@example' does not look like an email address.", tone: "amber" },
  { text: "- orders id 104 field 'customer_id': Value '99' does not exist in customers.id.", tone: "rose" },
  { text: "..." },
  { text: "Report saved to goodtoload-report/audit-report.html and opened in your browser.", tone: "teal" },
] as const;

/**
 * Checking a live database. A browser can't connect to one, so this writes
 * the command that does it from the visitor's own computer.
 */
export function DatabaseSection() {
  const [form, setForm] = useState<DbForm>(EMPTY);
  // The page is prerendered without knowing the visitor's computer, so it
  // starts on Mac or Linux and switches before the first paint on Windows.
  const [os, setOs] = useState<Os>("unix");
  useLayoutEffect(() => {
    if (/Win/i.test(navigator.userAgent)) setOs("windows");
  }, []);
  const problems = formProblems(form);
  const ready = isComplete(form);
  const set = (patch: Partial<DbForm>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <section id="databases" className="scroll-mt-16 bg-slate-50">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[1fr_1.3fr] lg:gap-10 xl:gap-14">
        <div className="min-w-0">
          <p className="text-sm font-semibold tracking-wide text-teal-700 uppercase">Live databases</p>
          <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Check a live database</h2>
          <p className="mt-3 leading-relaxed text-slate-600">
            PostgreSQL, MySQL and MariaDB. A browser cannot connect to a database, so GoodToLoad does it from your computer: say where the database is,
            copy one command, and paste it into a terminal. Nothing you type here leaves this page.
          </p>
          <ul className="mt-8 space-y-5">
            {PROMISES.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-100">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600">{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <figure className="mt-10 overflow-hidden rounded-2xl bg-slate-950 shadow-xl ring-1 ring-slate-900/10" aria-label="What a check looks like in the terminal">
            <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-2.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-300/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
              <span className="ml-2 text-xs text-slate-400">What you will see</span>
            </div>
            <pre className="p-4 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-wrap text-slate-300">
              {TERMINAL.map((line, n) => (
                <span
                  key={n}
                  className={`block ${"dim" in line ? "text-slate-500" : ""} ${"strong" in line ? "font-semibold text-white" : ""} ${
                    "tone" in line ? { amber: "text-amber-300", rose: "text-rose-300", teal: "text-teal-300" }[line.tone] : ""
                  }`}
                >
                  {line.text || " "}
                </span>
              ))}
            </pre>
          </figure>
          <p className="mt-4 text-sm">
            <a href={EXAMPLE_REPORT} target="_blank" rel="noopener" className="font-semibold text-teal-700 underline-offset-2 hover:underline">
              See an example database check &rarr;
            </a>
            <span className="mt-0.5 block text-xs text-slate-500">The full report from a made-up bakery&rsquo;s PostgreSQL database, broken links included.</span>
          </p>
        </div>

        <Card className="self-start p-6 sm:p-8">
          <form onSubmit={(e) => e.preventDefault()} autoComplete="off" aria-label="Your database">
            <fieldset>
              <legend className="text-sm font-semibold text-slate-900">Your database</legend>
              <div className="mt-3 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1" role="radiogroup" aria-label="Database type">
                {(Object.keys(DB_KINDS) as DbKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    role="radio"
                    aria-checked={form.kind === kind}
                    onClick={() => set({ kind })}
                    className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold whitespace-nowrap transition ${
                      form.kind === kind ? "bg-white text-teal-800 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Database className="h-4 w-4" aria-hidden="true" />
                    {DB_KINDS[kind].label}
                  </button>
                ))}
              </div>

              <div className="mt-5 grid grid-cols-6 gap-4">
                <Field label="Host" className="col-span-4" problem={problems.host} placeholder="db.example.com" value={form.host} onChange={(host) => set({ host })} />
                <Field
                  label="Port"
                  className="col-span-2"
                  problem={problems.port}
                  placeholder={String(DB_KINDS[form.kind].port)}
                  value={form.port}
                  onChange={(port) => set({ port })}
                  inputMode="numeric"
                />
                <Field label="Database name" className="col-span-6 sm:col-span-3" problem={problems.database} placeholder="shop" value={form.database} onChange={(database) => set({ database })} />
                <Field label="User name" className="col-span-6 sm:col-span-3" problem={problems.user} placeholder="reader" value={form.user} onChange={(user) => set({ user })} />
                <Field
                  label="Tables (optional)"
                  className="col-span-6"
                  problem={problems.tables}
                  hint="Separated by commas. Leave empty to pick them when it runs."
                  placeholder="customers, orders"
                  value={form.tables}
                  onChange={(tables) => set({ tables })}
                />
              </div>

              <label className="mt-4 flex items-start gap-3 text-sm text-slate-700">
                <input type="checkbox" checked={form.ssl} onChange={(e) => set({ ssl: e.target.checked })} className="mt-0.5 h-4 w-4 rounded accent-teal-700" />
                <span>
                  It needs an encrypted connection
                  <span className="block text-xs text-slate-500">Most hosted databases do: Supabase, Neon, Amazon RDS, PlanetScale.</span>
                </span>
              </label>
              {form.ssl && (
                <label className="mt-3 ml-7 flex items-start gap-3 text-sm text-slate-700">
                  <input type="checkbox" checked={form.verify} onChange={(e) => set({ verify: e.target.checked })} className="mt-0.5 h-4 w-4 rounded accent-teal-700" />
                  <span>
                    Also check the server&rsquo;s certificate
                    <span className="block text-xs text-slate-500">
                      Proves you are connected to your real database and not something pretending to be it. If it then will not connect, your host signs its own
                      certificates: untick this, and the connection is still encrypted.
                    </span>
                  </span>
                </label>
              )}
            </fieldset>
          </form>

          <div className="mt-8 border-t border-slate-100 pt-6">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold whitespace-nowrap text-slate-900">Your command</h3>
              <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold" role="tablist" aria-label="Your computer">
                {(
                  [
                    ["windows", "Windows"],
                    ["unix", "Mac or Linux"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={os === value}
                    onClick={() => setOs(value)}
                    className={`rounded-md px-2.5 py-1 whitespace-nowrap transition ${os === value ? "bg-white text-teal-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <ol className="mt-4 space-y-5">
              {os === "windows" ? (
                <>
                  <Step n={1} title="Once: install Python">
                    <p className="text-xs text-slate-500">
                      Skip this if you have Python from python.org. Otherwise paste this into PowerShell, or{" "}
                      <a href="https://www.python.org/downloads/" target="_blank" rel="noreferrer" className="font-semibold text-teal-700 underline">
                        download it from python.org
                      </a>{" "}
                      and keep the installer&rsquo;s usual options. Then open a new PowerShell window, so Python is found.
                    </p>
                    <CommandBox command={INSTALL_PYTHON} shell="PowerShell" label="Copy the Python install command" />
                  </Step>
                  <Step n={2} title="Once: install GoodToLoad">
                    <p className="text-xs text-slate-500">If it warns that a folder is not on PATH, that is fine: the next command does not need it.</p>
                    <CommandBox command={installCommand(form.kind)} shell="PowerShell" label="Copy the GoodToLoad install command" />
                  </Step>
                </>
              ) : (
                <Step n={1} title="Once: install uv">
                  <p className="text-xs text-slate-500">
                    uv fetches Python and GoodToLoad for you. Skip this if you have it. Paste it into Terminal, then open a new window so it is found.
                  </p>
                  <CommandBox command={INSTALL_UV} shell="Terminal" label="Copy the uv install command" />
                </Step>
              )}
              <Step n={os === "windows" ? 3 : 2} title="Check the database">
                {ready ? (
                  <CommandBox command={connectCommand(form, os)} shell={os === "windows" ? "PowerShell" : "Terminal"} label="Copy the check command" />
                ) : (
                  <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-500 ring-1 ring-slate-200 ring-inset">
                    Fill in the host, database name and user name, and your command appears here.
                  </p>
                )}
              </Step>
              <Step n={os === "windows" ? 4 : 3} title="Type the password when it asks">
                <p className="text-sm text-slate-600">The report opens in your browser, and the checks are saved next to it.</p>
                {ready && (
                  <p className="mt-2 text-xs text-slate-500">
                    Run the same checks again later with{" "}
                    <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] break-all text-slate-700">{againCommand(form, os)}</code>
                  </p>
                )}
              </Step>
            </ol>
          </div>
        </Card>
      </div>
    </section>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  problem,
  hint,
  className = "",
  inputMode,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  problem?: string;
  hint?: string;
  className?: string;
  inputMode?: "numeric";
}) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-xs font-semibold text-slate-700">
        {label}
      </label>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem || hint ? noteId : undefined}
        className={`mt-1.5 w-full rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-inset placeholder:text-slate-400 focus:outline-none focus:ring-2 ${
          problem ? "ring-rose-300 focus:ring-rose-500" : "ring-slate-300 focus:ring-teal-600"
        }`}
      />
      {(problem || hint) && (
        <p id={noteId} className={`mt-1 text-xs ${problem ? "text-rose-600" : "text-slate-500"}`}>
          {problem ?? hint}
        </p>
      )}
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-teal-700 text-xs font-bold text-white">{n}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
        {children}
      </div>
    </li>
  );
}

/** A command in a dark box with a copy button. */
function CommandBox({ command, label, shell }: { command: string; label: string; shell: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard permission: the text is selectable, which is enough.
    }
  };
  return (
    <div className="overflow-hidden rounded-xl bg-slate-950 ring-1 ring-slate-900/10">
      <div className="flex items-center justify-between border-b border-white/10 py-1.5 pr-1.5 pl-4">
        <span className="text-[11px] font-medium text-slate-400">{shell}</span>
        <button
          type="button"
          onClick={copy}
          aria-label={label}
          className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-white/20"
        >
          {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <code className="block px-4 py-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-teal-100">{command}</code>
    </div>
  );
}
