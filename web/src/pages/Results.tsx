import { useMemo, useState } from "react";
import { ArrowLeft, CircleCheck, ClipboardCheck, Download, FileJson, ListFilter, RotateCcw, Table2, TriangleAlert } from "lucide-react";
import { countBy, datasetLabel, datasetNoun, NO_FILTERS, type IssueChange, type IssueFilters } from "../lib/analysis";
import { downloadText, reportName } from "../lib/download";
import { ruleInfo, SEVERITIES, SEVERITY_LABEL } from "../lib/rules";
import type { AuditOutcome, Issue } from "../lib/types";
import { Card, ScoreRing, SEVERITY_STYLE } from "../components/ui";
import { IssueList } from "../components/results/IssueList";
import { IssueDrawer } from "../components/results/IssueDrawer";
import { DataView } from "../components/results/DataView";
import { ChecksView } from "../components/results/ChecksView";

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

export function Results({ title, backLabel, outcome, onBack, onRerun, onRunRules, onResetRules, change }: Props) {
  const { report, datasets } = outcome;
  const issues = report.issues;
  const passed = report.status === "PASSED";
  const [tab, setTab] = useState<Tab>("issues");
  const [filters, setFilters] = useState<IssueFilters>(NO_FILTERS);
  const [selected, setSelected] = useState<Issue | null>(null);
  const [focus, setFocus] = useState<{ dataset: string; row: number } | null>(null);

  const byFile = useMemo(() => countBy(issues, (i) => i.dataset), [issues]);
  const byRule = useMemo(() => countBy(issues, (i) => i.rule), [issues]);
  const fileCount = Object.keys(datasets).length;
  const noun = datasetNoun(datasets);
  const name = reportName(title, new Date(report.generatedAt));
  const editable = outcome.rules && outcome.rulesYaml && outcome.rulesOrigin && onRunRules;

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
            onClick={() => downloadText(`${name}.html`, outcome.html, "text/html")}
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
          passed ? "bg-emerald-50 text-emerald-950 ring-emerald-200" : "bg-rose-50 text-rose-950 ring-rose-200"
        }`}
      >
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${passed ? "bg-emerald-600" : "bg-rose-600"} text-white`}>
          {passed ? <CircleCheck className="h-5 w-5" aria-hidden="true" /> : <TriangleAlert className="h-5 w-5" aria-hidden="true" />}
        </span>
        <div>
          <p className="text-lg font-bold">{passed ? "Ready to use" : "Not ready to use yet"}</p>
          <p className="mt-0.5 text-sm opacity-80">
            {passed
              ? outcome.rulesOrigin === "suggested"
                ? "None of the problems GoodToLoad looked for turned up. See What we checked for the full list."
                : "Every row in every file passed every check."
              : `${report.issueCount} ${report.issueCount === 1 ? "problem needs" : "problems need"} fixing first. Start with the critical ones: they break imports and links between files.`}
          </p>
        </div>
      </div>

      {/* Numbers */}
      <div className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="col-span-2 flex items-center gap-5 p-5 lg:col-span-1">
          <ScoreRing score={report.qualityScore} size={96} />
          <div>
            <p className="text-sm font-semibold">Quality score</p>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-500">The share of rows with no problems: 80 means eight rows in ten are clean.</p>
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
            <IssueList issues={issues} filters={filters} onFilters={setFilters} onSelect={setSelected} />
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
