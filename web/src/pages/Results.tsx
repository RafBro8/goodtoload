import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CircleCheck, ClipboardCheck, Download, FileJson, ListFilter, RotateCcw, Table2, TriangleAlert } from "lucide-react";
import { countBy, datasetLabel, datasetNoun, NO_FILTERS, type IssueChange, type IssueFilters } from "../lib/analysis";
import { downloadText, reportName } from "../lib/download";
import { ruleInfo, SEVERITIES, SEVERITY_LABEL } from "../lib/rules";
import { applyAnswers } from "../lib/ruleEdit";
import type { AuditOutcome, Issue, Question } from "../lib/types";
import { Card, ScoreRing, SEVERITY_STYLE } from "../components/ui";
import { IssueList } from "../components/results/IssueList";
import { IssueDrawer } from "../components/results/IssueDrawer";
import { DataView } from "../components/results/DataView";
import { ChangeSummary, ChecksView } from "../components/results/ChecksView";
import { QuickQuestions } from "../components/results/QuickQuestions";
import { FixItCard } from "../components/results/FixItCard";
import { NotifySignup } from "../components/NotifySignup";

interface Props {
  title: string;
  /** Where the back link goes, in words: "All samples" or "Start again". */
  backLabel: string;
  outcome: AuditOutcome;
  onBack: () => void;
  onRerun: () => void;
  /** For a visitor's own files: run them again with these rules. */
  onRunRules?: (rules: string) => Promise<string[] | null>;
  /** For a sample whose rules were edited: go back to the sample's own. */
  onResetRules?: () => void;
  /** What the last edit to the rules did to the results. */
  change?: IssueChange;
}

type Tab = "issues" | "data" | "checks";

/**
 * The HTML report with a note of the checks still waiting, when there are
 * any. The engine leaves a marked slot for it, because only this page knows
 * which questions the visitor has answered "no" to (those are not waiting).
 */
export function reportWithPending(html: string, open: Question[]): string {
  if (!open.length) return html;
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const note =
    '<p class="pending"><strong>Not every check has run yet.</strong> ' +
    `Still to confirm: ${open.map((q) => escape(q.notChecked)).join("; ")}. ` +
    "Until these are confirmed, the result above covers only the checks that ran.</p>";
  return html.replace("<!--not-checked-->", note);
}

/** "whether a, whether b and whether c", or the first three and how many more. */
export function notCheckedList(questions: Question[]): string {
  const shown = questions.slice(0, 3).map((q) => q.notChecked);
  const more = questions.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown.join("");
}

export function Results({ title, backLabel, outcome, onBack, onRerun, onRunRules, onResetRules, change }: Props) {
  const { report, datasets } = outcome;
  const issues = report.issues;
  const passed = report.status === "PASSED";
  const [tab, setTab] = useState<Tab>("issues");
  const [filters, setFilters] = useState<IssueFilters>(NO_FILTERS);
  const [selected, setSelected] = useState<Issue | null>(null);
  const [focus, setFocus] = useState<{ dataset: string; row: number } | null>(null);
  // Questions answered "no" stay answered when the files run again.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // Whether the results showing came from answering the questions, so what
  // the answers changed is shown next to them.
  const answering = useRef(false);
  const [fromAnswers, setFromAnswers] = useState(false);
  useEffect(() => {
    setFromAnswers(answering.current);
    answering.current = false;
  }, [outcome]);
  const open = (outcome.questions ?? []).filter((q) => !dismissed.has(q.id));
  const tone = !passed ? "fail" : open.length ? "unsure" : "pass";

  const byFile = useMemo(() => countBy(issues, (i) => i.dataset), [issues]);
  const byRule = useMemo(() => countBy(issues, (i) => i.rule), [issues]);
  const fileCount = Object.keys(datasets).length;
  const noun = datasetNoun(datasets);
  const name = reportName(title, new Date(report.generatedAt));
  const editable = outcome.rules && outcome.rulesYaml && outcome.rulesOrigin && onRunRules;

  const answer = async (yes: Question[], no: Question[]): Promise<string[] | null> => {
    if (no.length) setDismissed((d) => new Set([...d, ...no.map((q) => q.id)]));
    if (!yes.length || !outcome.rules || !onRunRules) return null;
    answering.current = true;
    const problems = await onRunRules(JSON.stringify(applyAnswers(outcome.rules, yes)));
    if (problems) answering.current = false;
    return problems;
  };

  const showFiltered = (f: Partial<IssueFilters>) => {
    setFilters({ ...NO_FILTERS, ...f });
    setTab("issues");
    document.getElementById("details")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <main className="mx-auto max-w-6xl px-4 pt-8 pb-20 sm:px-6">
      {/* Title and actions */}
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div>
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {backLabel}
          </button>
          <h1 className="mt-2 text-2xl font-bold tracking-tight break-words sm:text-3xl">{title}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {report.rowsChecked} {report.rowsChecked === 1 ? "row" : "rows"} in {fileCount} {fileCount === 1 ? noun.one : noun.many}, against {outcome.checkCount} checks, in{" "}
            {outcome.durationMs < 1000 ? `${outcome.durationMs} ms` : `${(outcome.durationMs / 1000).toFixed(1)} s`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => downloadText(`${name}.html`, reportWithPending(outcome.html, open), "text/html")}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Report
          </button>
          <button
            type="button"
            onClick={() => downloadText(`${name}.json`, JSON.stringify(report, null, 2), "application/json")}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <FileJson className="h-4 w-4" aria-hidden="true" />
            JSON
          </button>
          <button
            type="button"
            onClick={onRerun}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Run again
          </button>
        </div>
      </div>

      {/* Verdict */}
      <div
        className={`mt-6 flex items-start gap-4 rounded-2xl p-5 ring-1 ${
          tone === "pass"
            ? "bg-emerald-50 text-emerald-950 ring-emerald-200"
            : tone === "unsure"
              ? "bg-amber-50 text-amber-950 ring-amber-200"
              : "bg-rose-50 text-rose-950 ring-rose-200"
        }`}
      >
        <span
          className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${
            tone === "pass" ? "bg-emerald-600" : tone === "unsure" ? "bg-amber-500" : "bg-rose-600"
          } text-white`}
        >
          {passed ? <CircleCheck className="h-5 w-5" aria-hidden="true" /> : <TriangleAlert className="h-5 w-5" aria-hidden="true" />}
        </span>
        <div>
          <p className="text-lg font-bold">
            {tone === "pass" ? "Good to load" : tone === "unsure" ? "Good to load once you confirm the checks" : "Not good to load yet"}
          </p>
          <p className="mt-0.5 text-sm opacity-80">
            {tone === "unsure"
              ? `No problems found in the ${outcome.checkCount} ${outcome.checkCount === 1 ? "check" : "checks"} that ran, but some checks are waiting for your answer.`
              : passed
              ? `No problems found in the ${outcome.checkCount} ${outcome.checkCount === 1 ? "check" : "checks"} that ran.`
              : `${report.issueCount} ${report.issueCount === 1 ? "problem needs" : "problems need"} fixing first. Start with the critical ones: they break imports and links between files.`}
            {tone === "pass" && editable && " See What we checked for the full list."}
          </p>
          {open.length > 0 && (
            <p className="mt-1.5 text-sm">
              <span className="font-semibold">Not checked yet:</span> {notCheckedList(open)}.{" "}
              <a href="#questions" className="font-semibold underline underline-offset-2">
                {open.length === 1 ? "Answer one quick question" : `Answer ${open.length} quick questions`}
              </a>{" "}
              to check {open.length === 1 ? "it" : "them"} too.
            </p>
          )}
        </div>
      </div>

      {fromAnswers && change && (
        <div className="mt-5">
          <ChangeSummary change={change} what="Your answers" />
        </div>
      )}
      {open.length > 0 && editable && <QuickQuestions questions={open} showDataset={fileCount > 1} onAnswer={answer} />}

      {/* Numbers */}
      <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Card className="col-span-2 flex items-center gap-5 p-5">
          <ScoreRing score={report.qualityScore} size={96} pending={tone === "unsure"} />
          <div>
            <p className="text-sm font-semibold">{tone === "unsure" ? "Rows that passed the checks that ran" : "Rows that passed every check"}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
              {tone === "unsure" ? "Not final until you confirm the checks still waiting." : "80 means eight rows in ten passed."}
            </p>
          </div>
        </Card>
        {[
          [noun.label, fileCount, null],
          ["Rows checked", report.rowsChecked, null],
          ["Problems found", report.issueCount, issues.length ? SEVERITIES.filter((s) => report.severityCounts[s]) : null],
        ].map(([label, value, split]) => (
          <Card key={String(label)} className={`p-5 ${Array.isArray(split) ? "col-span-2 lg:col-span-1" : ""}`}>
            <p className="text-sm font-medium text-slate-500">{String(label)}</p>
            <p className="mt-1 text-3xl font-extrabold tracking-tight">{String(value)}</p>
            {Array.isArray(split) && (
              <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600">
                {split.map((s) => (
                  <span key={s} className="inline-flex items-center gap-1.5">
                    <span className={`h-2 w-2 rounded-full ${SEVERITY_STYLE[s].dot}`} aria-hidden="true" />
                    {report.severityCounts[s]} {SEVERITY_LABEL[s].toLowerCase()}
                  </span>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>

      {/* Breakdown */}
      {issues.length > 0 && (
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          {[
            { title: "Where the problems are", rows: byFile.map(([k, n]) => ({ key: k, label: datasetLabel(k), n, pick: () => showFiltered({ dataset: k }) })) },
            { title: "What kind of problems", rows: byRule.map(([k, n]) => ({ key: k, label: ruleInfo(k).title, n, pick: () => showFiltered({ rule: k }) })) },
          ].map((panel) => {
            const max = Math.max(...panel.rows.map((r) => r.n));
            return (
              <Card key={panel.title} className="p-5">
                <h2 className="text-sm font-semibold">{panel.title}</h2>
                <ul className="mt-3 space-y-1">
                  {panel.rows.map((r) => (
                    <li key={r.key}>
                      <button
                        type="button"
                        onClick={r.pick}
                        title={`Show only: ${r.label}`}
                        className="group grid w-full grid-cols-[minmax(0,1fr)_5rem_1.5rem] sm:grid-cols-[minmax(0,14rem)_1fr_2rem] items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50"
                      >
                        <span className="leading-snug text-slate-700 group-hover:text-slate-900">{r.label}</span>
                        <span className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <span className="block h-full rounded-full bg-teal-600/80" style={{ width: `${(r.n / max) * 100}%` }} />
                        </span>
                        <span className="text-right font-semibold tabular-nums text-slate-700">{r.n}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
        </div>
      )}

      {/* The visitor's own files have problems: offer to fix them. Not for the samples. */}
      {issues.length > 0 && outcome.rulesOrigin && !outcome.rulesOrigin.startsWith("sample") && <FixItCard />}
      {/* Their own files, problems or not: the moment automatic checks make sense. */}
      {outcome.rulesOrigin && !outcome.rulesOrigin.startsWith("sample") && <NotifySignup className="mt-5" />}

      {/* Details */}
      <section id="details" className="mt-10 scroll-mt-20">
        <div role="tablist" aria-label="Results" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200">
          {[
            { id: "issues" as const, label: "Problems", icon: ListFilter, count: issues.length },
            { id: "data" as const, label: "Data", icon: Table2, count: null },
            ...(editable ? [{ id: "checks" as const, label: "What we checked", icon: ClipboardCheck, count: null }] : []),
          ].map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold whitespace-nowrap transition ${
                tab === id ? "border-teal-700 text-teal-800" : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
              {count !== null && <span className="rounded-full bg-slate-100 px-2 text-xs text-slate-600">{count}</span>}
            </button>
          ))}
        </div>
        <div className="mt-5" role="tabpanel">
          {tab === "issues" ? (
            <IssueList issues={issues} pending={open.length} filters={filters} onFilters={setFilters} onSelect={setSelected} />
          ) : tab === "checks" && editable ? (
            <ChecksView
              rules={outcome.rules!}
              rulesYaml={outcome.rulesYaml!}
              origin={outcome.rulesOrigin!}
              datasets={datasets}
              onRun={onRunRules!}
              onReset={onResetRules}
              change={change}
            />
          ) : (
            <DataView datasets={datasets} issues={issues} focus={focus} onSelect={setSelected} />
          )}
        </div>
      </section>

      <IssueDrawer
        issue={selected}
        issues={issues}
        datasets={datasets}
        onClose={() => setSelected(null)}
        onShowInData={(i) => {
          setSelected(null);
          setFocus({ dataset: i.dataset, row: i.row_number ?? 2 });
          setTab("data");
        }}
      />
    </main>
  );
}
