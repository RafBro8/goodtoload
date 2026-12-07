import { useState } from "react";
import { Check, Download, FileCog, FlaskConical, PencilLine, RotateCcw, Sparkles } from "lucide-react";
import { datasetLabel, type IssueChange } from "../../lib/analysis";
import { ruleInfo } from "../../lib/rules";
import { describeChecks } from "../../lib/checks";
import { downloadText } from "../../lib/download";
import type { AuditOutcome, Dataset, Issue, RulesConfig } from "../../lib/types";
import { Card } from "../ui";
import { RuleEditor } from "./RuleEditor";

interface Props {
  rules: RulesConfig;
  rulesYaml: string;
  origin: NonNullable<AuditOutcome["rulesOrigin"]>;
  datasets: Record<string, Dataset>;
  /** Runs the same files with new rules: problems to show, or null when it ran. */
  onRun: (rules: string) => Promise<string[] | null>;
  /** For an edited sample: back to the sample's own rules. */
  onReset?: () => void;
  /** What the last change to the rules did to the results, if there was one. */
  change?: IssueChange;
}

const ORIGIN = {
  suggested: {
    icon: Sparkles,
    text: "GoodToLoad picked these checks by looking at your files, and only where the data clearly calls for them, so you are not buried in false alarms. They are a starting point: you know your business better than any automatic guess. Edit them, or add your own, such as which values a column may hold or the lowest number it may contain, then download your rules to run the same checks next time.",
  },
  custom: { icon: PencilLine, text: "You have edited these checks. Download them to run exactly the same checks on next month's file." },
  file: { icon: FileCog, text: "These checks came from the rules file you dropped in with your data." },
  sample: {
    icon: FlaskConical,
    text: "These are the rules this sample is checked against. The data stays the same: change what counts as a problem, run it again, and see which problems appear or disappear.",
  },
  "sample-edited": {
    icon: PencilLine,
    text: "You have changed this sample's rules. The results above are from your version; go back to the original whenever you like.",
  },
} as const;

/**
 * What was checked, file by file, and the way to change it.
 *
 * A pass is only as meaningful as the list of what was looked for, so the
 * list is shown in full; and since an automatic guess will sometimes be
 * wrong about a column, changing it is one click from reading it.
 */
export function ChecksView({ rules, rulesYaml, origin, datasets, onRun, onReset, change }: Props) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <RuleEditor
        rules={rules}
        rulesYaml={rulesYaml}
        datasets={datasets}
        onCancel={() => setEditing(false)}
        onRun={async (text) => {
          const problems = await onRun(text);
          if (!problems) setEditing(false);
          return problems;
        }}
      />
    );
  }

  const { icon: Icon, text } = ORIGIN[origin];
  const across = rules.reconciliation_rules?.length ?? 0;

  return (
    <div>
      {change && <ChangeSummary change={change} />}
      <div className="flex flex-col gap-4 rounded-2xl bg-teal-50/70 p-4 text-sm text-teal-950 ring-1 ring-teal-100 sm:flex-row sm:items-center">
        <Icon className="hidden h-4 w-4 shrink-0 text-teal-700 sm:block" aria-hidden="true" />
        <p className="flex-1">{text}</p>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            <PencilLine className="h-4 w-4" aria-hidden="true" />
            {origin === "sample" || origin === "sample-edited" ? "Change the rules" : "Edit or add checks"}
          </button>
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-200 hover:bg-teal-50"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Back to the sample's rules
            </button>
          )}
          <button
            type="button"
            onClick={() => downloadText("goodtoload-rules.yml", rulesYaml, "text/yaml")}
            className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-semibold text-teal-900 ring-1 ring-teal-200 hover:bg-teal-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Download rules
          </button>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        {Object.entries(rules.datasets).map(([name, dataset]) => {
          const data = datasets[name];
          return (
            <Card key={name} className="p-5">
              <h3 className="font-semibold">{datasetLabel(name)}</h3>
              {data && (
                <p className="mt-0.5 text-xs text-slate-500">
                  <span className="font-mono">{data.source}</span>
                  {data.readAs && <> · read as {data.readAs}</>} · {data.rows.length} rows
                </p>
              )}
              <ul className="mt-4 space-y-2">
                {describeChecks(dataset).map((line) => (
                  <li key={line} className="flex gap-2.5 text-sm leading-relaxed text-slate-700">
                    <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-teal-600" aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </Card>
          );
        })}
      </div>

      {across > 0 && (
        <p className="mt-4 text-sm text-slate-600">
          Plus {across} {across === 1 ? "rule that checks totals" : "rules that check totals"} across files, which you can see and change in the rules file view.
        </p>
      )}
    </div>
  );
}

/** How many problems a list shows before "and N more". */
const SHOWN = 6;

/** "Products, row 3, price -5.00: Number too low" */
function describeIssue(i: Issue): string {
  const where = [datasetLabel(i.dataset), i.row_number ? `row ${i.row_number}` : null, i.field].filter(Boolean).join(", ");
  const value = i.actual_value ? ` "${i.actual_value}"` : "";
  return `${where}${value}: ${ruleInfo(i.rule).title}`;
}

/**
 * What the last change to the rules did. The data didn't change, so the
 * point of changing a rule is which problems appear or disappear; without
 * this, all a visitor sees is one number going from 16 to 15.
 */
export function ChangeSummary({ change, what = "Your change" }: { change: IssueChange; what?: string }) {
  const { removed, added, before, after } = change;
  const diff = after - before;
  const headline =
    removed.length === 0 && added.length === 0
      ? `${what} did not alter the results: the same ${after} ${after === 1 ? "problem is" : "problems are"} flagged.`
      : diff === 0
        ? `${what} swapped which problems are flagged (still ${after}).`
        : `${what}: ${Math.abs(diff)} ${diff < 0 ? "fewer" : "more"} ${Math.abs(diff) === 1 ? "problem" : "problems"} (${before} → ${after}).`;
  const list = (title: string, items: Issue[], tone: string) =>
    items.length > 0 && (
      <div className="mt-3">
        <p className={`text-xs font-semibold tracking-wide uppercase ${tone}`}>{title}</p>
        <ul className="mt-1 space-y-1">
          {items.slice(0, SHOWN).map((i, n) => (
            <li key={n} className="text-sm text-slate-700">
              {describeIssue(i)}
            </li>
          ))}
          {items.length > SHOWN && <li className="text-sm text-slate-500">and {items.length - SHOWN} more</li>}
        </ul>
      </div>
    );
  return (
    <div role="status" className="mb-5 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <p className="font-semibold">{headline}</p>
      {list("No longer flagged", removed, "text-emerald-700")}
      {list("Newly flagged", added, "text-rose-700")}
    </div>
  );
}
