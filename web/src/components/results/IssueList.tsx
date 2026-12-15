import { useMemo } from "react";
import { ChevronRight, PartyPopper, Search, X } from "lucide-react";
import { countBy, datasetLabel, filterIssues, NO_FILTERS, sortIssues, type IssueFilters } from "../../lib/analysis";
import { ruleInfo, SEVERITIES, SEVERITY_LABEL } from "../../lib/rules";
import type { Issue } from "../../lib/types";
import { SEVERITY_STYLE, SeverityBadge } from "../ui";

interface Props {
  issues: Issue[];
  /** Checks still waiting for the visitor's answer. While any are, a clean
   * list means "nothing found so far", never "ready to import". */
  pending?: number;
  filters: IssueFilters;
  onFilters: (f: IssueFilters) => void;
  onSelect: (issue: Issue) => void;
}

const selectClass =
  "min-w-0 flex-1 rounded-lg border-0 bg-white py-2 pr-8 pl-3 text-sm text-slate-700 shadow-sm ring-1 ring-slate-200 focus:ring-2 focus:ring-teal-600";

export function IssueList({ issues, pending = 0, filters, onFilters, onSelect }: Props) {
  const shown = useMemo(() => sortIssues(filterIssues(issues, filters)), [issues, filters]);
  const bySeverity = useMemo(() => new Map(countBy(issues, (i) => i.severity)), [issues]);
  const files = useMemo(() => countBy(issues, (i) => i.dataset), [issues]);
  const rules = useMemo(() => countBy(issues, (i) => i.rule), [issues]);
  const filtered = filters !== NO_FILTERS && JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  if (issues.length === 0) {
    return (
      <div className="grid place-items-center rounded-2xl bg-white px-6 py-16 text-center ring-1 ring-slate-200/80">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
          <PartyPopper className="h-7 w-7" aria-hidden="true" />
        </span>
        <h3 className="mt-4 text-lg font-semibold">{pending ? "Nothing to fix so far" : "Nothing to fix"}</h3>
        <p className="mt-1 max-w-sm text-sm text-slate-600">
          {pending
            ? "Every row passed the checks that ran. The data will be ready to import once you confirm which checks to run."
            : "Every row in every file passed every check. This data is ready to import."}
        </p>
      </div>
    );
  }

  return (
    <div>
      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-2xl bg-slate-100/70 p-3 lg:flex-row lg:items-center">
        <label className="relative flex-1">
          <span className="sr-only">Search issues</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={filters.query}
            onChange={(e) => onFilters({ ...filters, query: e.target.value })}
            placeholder="Search by value, column or message"
            className="w-full rounded-lg border-0 bg-white py-2 pr-3 pl-9 text-sm shadow-sm ring-1 ring-slate-200 placeholder:text-slate-400 focus:ring-2 focus:ring-teal-600"
          />
        </label>
        <div role="radiogroup" aria-label="Severity" className="flex rounded-lg bg-white p-1 shadow-sm ring-1 ring-slate-200">
          {(["ALL", ...SEVERITIES.filter((s) => bySeverity.has(s))] as const).map((s) => {
            const active = filters.severity === s;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onFilters({ ...filters, severity: s })}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  active ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {s !== "ALL" && <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY_STYLE[s].dot}`} aria-hidden="true" />}
                {s === "ALL" ? "All" : SEVERITY_LABEL[s]}
                <span className={`text-xs ${active ? "text-slate-300" : "text-slate-400"}`}>{s === "ALL" ? issues.length : bySeverity.get(s)}</span>
              </button>
            );
          })}
        </div>
        <div className="flex w-full gap-2 lg:w-auto">
          <select aria-label="File" value={filters.dataset} onChange={(e) => onFilters({ ...filters, dataset: e.target.value })} className={selectClass}>
            <option value="ALL">All files</option>
            {files.map(([name, n]) => (
              <option key={name} value={name}>
                {datasetLabel(name)} ({n})
              </option>
            ))}
          </select>
          <select aria-label="Problem type" value={filters.rule} onChange={(e) => onFilters({ ...filters, rule: e.target.value })} className={selectClass}>
            <option value="ALL">All problem types</option>
            {rules.map(([rule, n]) => (
              <option key={rule} value={rule}>
                {ruleInfo(rule).title} ({n})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
        <p aria-live="polite">
          {filtered ? `Showing ${shown.length} of ${issues.length} problems` : `${issues.length} problems, worst first`}
        </p>
        {filtered && (
          <button type="button" onClick={() => onFilters(NO_FILTERS)} className="inline-flex items-center gap-1 font-medium text-teal-700 hover:text-teal-900">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear filters
          </button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="mt-3 rounded-2xl bg-white px-6 py-10 text-center text-sm text-slate-500 ring-1 ring-slate-200/80">No problems match these filters.</p>
      ) : (
        <ul className="mt-3 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/80">
          {shown.map((issue, n) => {
            const info = ruleInfo(issue.rule);
            return (
              <li key={`${issue.dataset}-${issue.rule}-${issue.row_number}-${issue.field}-${n}`} className="border-b border-slate-100 last:border-0">
                <button
                  type="button"
                  onClick={() => onSelect(issue)}
                  className="group flex w-full items-start gap-4 px-4 py-4 text-left transition hover:bg-slate-50 sm:px-5"
                >
                  <span className={`mt-1 h-10 w-1 shrink-0 rounded-full ${SEVERITY_STYLE[issue.severity].bar}`} aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{info.title}</span>
                      <SeverityBadge severity={issue.severity} />
                    </span>
                    <span className="mt-1 block text-sm text-slate-600">{issue.message}</span>
                    <span className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">{datasetLabel(issue.dataset)}</span>
                      {issue.row_number != null && <span className="rounded-md bg-slate-100 px-1.5 py-0.5">Row {issue.row_number}</span>}
                      {issue.field && <span className="rounded-md bg-slate-100 px-1.5 py-0.5">{issue.field}</span>}
                      {issue.actual_value && <code className="rounded-md bg-slate-900/5 px-1.5 py-0.5 font-mono text-slate-700">{issue.actual_value}</code>}
                    </span>
                  </span>
                  <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-slate-500" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
