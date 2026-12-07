import { useId, useMemo, useState } from "react";
import { Braces, LoaderCircle, Play, Plus, RotateCcw, SlidersHorizontal, TriangleAlert, X } from "lucide-react";
import { datasetLabel } from "../../lib/analysis";
import {
  calculationOf,
  calculationRule,
  cloneRules,
  DATE_FORMATS,
  guessCalculation,
  KINDS,
  kindOf,
  linkKey,
  linkOf,
  OPERATORS,
  parseAllowed,
  tidyRules,
  withKind,
  withLink,
  type Calculation,
  type Kind,
  type Operator,
} from "../../lib/ruleEdit";
import type { Dataset, DatasetRules, FieldRules, RowRule, RulesConfig } from "../../lib/types";
import { Card } from "../ui";

interface Props {
  /** The rules that last ran: the starting point, and what Undo returns to. */
  rules: RulesConfig;
  rulesYaml: string;
  datasets: Record<string, Dataset>;
  /** Runs the files with these rules. Resolves to problems to show, or null when it ran. */
  onRun: (rules: string) => Promise<string[] | null>;
  onCancel: () => void;
}

type Mode = "form" | "yaml";

const control =
  "rounded-lg bg-white px-2.5 py-1.5 text-sm text-slate-800 ring-1 ring-slate-200 outline-none focus:ring-2 focus:ring-teal-600";

/**
 * Change what GoodToLoad checks, column by column, and run it again.
 *
 * The form covers what a person can reason about one column at a time,
 * plus the two rules people ask for most once that works: a column whose
 * values must exist in another file, and a number that must add up. Rules
 * it cannot show (a condition on some rows only) need the YAML view; the
 * form passes them through untouched, so nothing written there is lost.
 */
export function RuleEditor({ rules, rulesYaml, datasets, onRun, onCancel }: Props) {
  const [mode, setMode] = useState<Mode>("form");
  const [draft, setDraft] = useState<RulesConfig>(() => cloneRules(rules));
  const [yaml, setYaml] = useState(rulesYaml);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[] | null>(null);
  // Bumped by Undo, so the form's free-text boxes redraw from the rules too.
  const [version, setVersion] = useState(0);
  const yamlId = useId();

  const run = async () => {
    setBusy(true);
    setProblems(null);
    const result = await onRun(mode === "form" ? JSON.stringify(tidyRules(draft)) : yaml);
    setBusy(false);
    if (result) setProblems(result);
  };

  const undo = () => {
    setDraft(cloneRules(rules));
    setYaml(rulesYaml);
    setProblems(null);
    setVersion((v) => v + 1);
  };

  const setField = (dataset: string, column: string, change: (f: FieldRules) => FieldRules) =>
    setDraft((d) => {
      const next = cloneRules(d);
      const ds = next.datasets[dataset];
      ds.fields = { ...ds.fields, [column]: change(ds.fields?.[column] ?? {}) };
      return next;
    });

  const setDataset = (dataset: string, change: Partial<RulesConfig["datasets"][string]>) =>
    setDraft((d) => {
      const next = cloneRules(d);
      next.datasets[dataset] = { ...next.datasets[dataset], ...change };
      return next;
    });

  const columnsOf = (name: string) => datasets[name]?.columns ?? Object.keys(draft.datasets[name]?.fields ?? {});

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="How to edit" className="inline-flex rounded-xl bg-slate-100 p-1">
          {[
            { id: "form" as const, label: "Column by column", icon: SlidersHorizontal },
            { id: "yaml" as const, label: "Rules file (YAML)", icon: Braces },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => setMode(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                mode === id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-500">
          {mode === "form"
            ? "Switching to the rules file starts from the last run, not these edits."
            : "For anything the form does not cover, such as a rule for some rows only."}
        </p>
      </div>

      {problems && (
        <div role="alert" className="mt-4 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950 ring-1 ring-amber-200">
          <p className="flex items-center gap-2 font-semibold">
            <TriangleAlert className="h-4 w-4" aria-hidden="true" />
            {problems.length === 1 ? "One thing to fix before these checks can run" : `${problems.length} things to fix before these checks can run`}
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-6">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {mode === "form" ? (
        <div key={version} className="mt-5 space-y-5">
          {Object.entries(draft.datasets).map(([name, d]) => (
            <DatasetForm
              key={name}
              name={name}
              rules={d}
              columns={columnsOf(name)}
              others={Object.keys(draft.datasets).length > 1 ? Object.keys(draft.datasets).map((n) => [n, columnsOf(n)] as const) : []}
              onField={(column, change) => setField(name, column, change)}
              onDataset={(change) => setDataset(name, change)}
            />
          ))}
        </div>
      ) : (
        <div className="mt-5">
          <label htmlFor={yamlId} className="text-sm font-medium text-slate-700">
            Rules file
          </label>
          <textarea
            id={yamlId}
            value={yaml}
            onChange={(e) => setYaml(e.target.value)}
            spellCheck={false}
            rows={Math.min(28, Math.max(12, yaml.split("\n").length + 1))}
            className="mt-2 w-full rounded-2xl bg-slate-950 p-4 font-mono text-[13px] leading-relaxed text-slate-100 ring-1 ring-slate-800 outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>
      )}

      <div className="sticky bottom-0 mt-6 -mx-4 flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border sm:px-4">
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="inline-flex items-center gap-2 rounded-xl bg-linear-to-b from-teal-600 to-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-teal-700/20 transition hover:shadow-lg disabled:opacity-60"
        >
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
          {busy ? "Checking…" : "Run with these checks"}
        </button>
        <button type="button" onClick={undo} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Undo changes
        </button>
        <button type="button" onClick={onCancel} className="ml-auto rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
      </div>
    </div>
  );
}

function DatasetForm({
  name,
  rules,
  columns,
  others,
  onField,
  onDataset,
}: {
  name: string;
  rules: DatasetRules;
  columns: string[];
  /** Every dataset and its columns, when there is more than one to link to. */
  others: (readonly [string, string[]])[];
  onField: (column: string, change: (f: FieldRules) => FieldRules) => void;
  onDataset: (change: Partial<DatasetRules>) => void;
}) {
  const keyId = useId();
  // Rules the form can't show: a row rule with a condition or a fixed value,
  // a link from a column that isn't in the file. Kept, and counted, so
  // nobody is surprised to find them in the rules file later.
  const extra = useMemo(
    () =>
      (rules.row_rules ?? []).filter((r) => !calculationOf(r)).length +
      (rules.relationships ?? []).filter((r) => !columns.includes(r.field) || others.length === 0).length,
    [rules, columns, others],
  );
  const rowRules = rules.row_rules ?? [];
  const setCalculation = (index: number, c: Calculation | null) =>
    onDataset({
      row_rules: c === null ? rowRules.filter((_, i) => i !== index) : rowRules.map((r, i) => (i === index ? calculationRule(c, r) : r)),
    });

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-100 p-5">
        <div>
          <h3 className="font-semibold">{datasetLabel(name)}</h3>
          <p className="mt-0.5 font-mono text-xs text-slate-500">
            {rules.source}
            {rules.sheet ? ` · ${rules.sheet}` : ""}
            {rules.table ? ` · ${rules.table}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          <label htmlFor={keyId} className="flex items-center gap-2 text-slate-700">
            ID column
            <select
              id={keyId}
              value={rules.primary_key ?? ""}
              onChange={(e) => onDataset({ primary_key: e.target.value || undefined })}
              className={control}
            >
              <option value="">None</option>
              {columns.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={!!rules.unique_rows}
              onChange={(e) => onDataset({ unique_rows: e.target.checked })}
              className="h-4 w-4 accent-teal-700"
            />
            No duplicate rows
          </label>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[46rem] text-sm">
          <thead>
            <tr className="text-left text-xs font-semibold text-slate-500">
              <th scope="col" className="px-5 py-2.5">Column</th>
              <th scope="col" className="px-3 py-2.5">Must be filled in</th>
              <th scope="col" className="px-3 py-2.5">Holds</th>
              <th scope="col" className="px-3 py-2.5">Details</th>
              <th scope="col" className="px-3 py-2.5">No stray spaces</th>
              {others.length > 0 && (
                <th scope="col" className="px-3 py-2.5">
                  Must exist in
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {columns.map((column) => {
              const f = rules.fields?.[column] ?? {};
              const isKey = rules.primary_key === column;
              return (
                <tr key={column} className="border-t border-slate-100 align-middle">
                  <th scope="row" className="px-5 py-2.5 text-left font-medium whitespace-nowrap text-slate-800">
                    {column}
                    {isKey && <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-200">ID</span>}
                  </th>
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`${column} must be filled in`}
                      checked={isKey || !!f.required}
                      disabled={isKey}
                      onChange={(e) => onField(column, (x) => ({ ...x, required: e.target.checked }))}
                      className="h-4 w-4 accent-teal-700"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <select
                      aria-label={`What ${column} holds`}
                      value={kindOf(f)}
                      onChange={(e) => onField(column, (x) => withKind(x, e.target.value as Kind))}
                      className={control}
                    >
                      {KINDS.map((k) => (
                        <option key={k.value} value={k.value}>
                          {k.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-3 py-2.5">
                    <Details column={column} f={f} onChange={(change) => onField(column, change)} />
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`${column} has no stray spaces`}
                      checked={!!f.trim}
                      onChange={(e) => onField(column, (x) => ({ ...x, trim: e.target.checked }))}
                      className="h-4 w-4 accent-teal-700"
                    />
                  </td>
                  {others.length > 0 && (
                    <td className="px-3 py-2.5">
                      <select
                        aria-label={`Where every ${column} in ${datasetLabel(name)} must exist`}
                        value={linkOf(rules, column)}
                        onChange={(e) => onDataset({ relationships: withLink(rules, column, e.target.value) })}
                        className={`${control} max-w-56`}
                      >
                        <option value="">Not checked</option>
                        {others.map(([other, otherColumns]) => (
                          <optgroup key={other} label={datasetLabel(other)}>
                            {otherColumns
                              .filter((c) => !(other === name && c === column))
                              .map((c) => (
                                <option key={c} value={linkKey(other, c)}>
                                  {datasetLabel(other)} · {c}
                                </option>
                              ))}
                          </optgroup>
                        ))}
                      </select>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Calculations
        dataset={name}
        columns={columns}
        rules={rowRules}
        onChange={setCalculation}
        onAdd={() => onDataset({ row_rules: [...rowRules, calculationRule(guessCalculation(rules, columns))] })}
      />

      {extra > 0 && (
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          This file also has {extra === 1 ? "one more rule" : `${extra} more rules`} that the form does not show, such as a rule for some rows only.{" "}
          {extra === 1 ? "It is" : "They are"} kept as {extra === 1 ? "it is" : "they are"}; change them in the rules file view.
        </p>
      )}
    </Card>
  );
}

/**
 * Numbers that must add up on every row: a total that is quantity × price,
 * a balance that is credit − debit. Each one reads as a sentence, with the
 * columns and the sign as choices, so there is nothing to type or misspell.
 */
function Calculations({
  dataset,
  columns,
  rules,
  onChange,
  onAdd,
}: {
  dataset: string;
  columns: string[];
  rules: RowRule[];
  onChange: (index: number, c: Calculation | null) => void;
  onAdd: () => void;
}) {
  const shown = rules.map((r, index) => ({ index, calc: calculationOf(r) })).filter((x): x is { index: number; calc: Calculation } => x.calc !== null);
  const pick = (label: string, value: string, set: (v: string) => void) => (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)} className={`${control} max-w-48`}>
      {!columns.includes(value) && <option value={value}>{value}</option>}
      {columns.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  );

  return (
    <div className="border-t border-slate-100 px-5 py-4">
      <h4 className="text-sm font-semibold text-slate-800">Calculations</h4>
      <p className="mt-0.5 text-xs text-slate-500">
        Check that a number is worked out right on every row, such as a total that must equal quantity × price. Equal means equal to the cent.
      </p>
      {shown.length > 0 && (
        <ul className="mt-3 space-y-2">
          {shown.map(({ index, calc }, n) => {
            const set = (patch: Partial<Calculation>) => onChange(index, { ...calc, ...patch });
            const which = `calculation ${n + 1} in ${datasetLabel(dataset)}`;
            return (
              <li key={index} className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                {pick(`Column to check, ${which}`, calc.field, (field) => set({ field }))}
                <span>must equal</span>
                {pick(`First column, ${which}`, calc.left, (left) => set({ left }))}
                <select
                  aria-label={`Sign, ${which}`}
                  value={calc.op}
                  onChange={(e) => set({ op: e.target.value as Operator })}
                  className={control}
                >
                  {OPERATORS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label} {o.words}
                    </option>
                  ))}
                </select>
                {pick(`Second column, ${which}`, calc.right, (right) => set({ right }))}
                <button
                  type="button"
                  onClick={() => onChange(index, null)}
                  aria-label={`Remove ${which}`}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-700"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        onClick={onAdd}
        disabled={columns.length === 0}
        aria-label={`Add a calculation to ${datasetLabel(dataset)}`}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-teal-200 hover:bg-teal-50 disabled:opacity-50"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add a calculation
      </button>
    </div>
  );
}

/** The settings that depend on what the column holds. */
function Details({ column, f, onChange }: { column: string; f: FieldRules; onChange: (change: (f: FieldRules) => FieldRules) => void }) {
  const kind = kindOf(f);

  if (kind === "decimal") {
    return (
      <label className="flex items-center gap-2 whitespace-nowrap text-slate-600">
        Lowest allowed
        <input
          type="number"
          aria-label={`Lowest allowed ${column}`}
          value={f.min ?? ""}
          placeholder="any"
          onChange={(e) => onChange((x) => ({ ...x, min: e.target.value === "" ? undefined : Number(e.target.value) }))}
          className={`${control} w-24`}
        />
      </label>
    );
  }

  if (kind === "date") {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <select
          aria-label={`How ${column} dates are written`}
          value={f.format ?? "%Y-%m-%d"}
          onChange={(e) => onChange((x) => ({ ...x, format: e.target.value }))}
          className={control}
        >
          {DATE_FORMATS.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 whitespace-nowrap text-slate-600">
          <input
            type="checkbox"
            checked={!!f.not_future}
            onChange={(e) => onChange((x) => ({ ...x, not_future: e.target.checked }))}
            className="h-4 w-4 accent-teal-700"
          />
          Not in the future
        </label>
      </div>
    );
  }

  if (kind === "email") return <span className="text-xs text-slate-400">Checked for name@example.com shape</span>;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label className="flex items-center gap-2 whitespace-nowrap text-slate-600">
        <input
          type="checkbox"
          checked={!!f.consistent_case}
          onChange={(e) => onChange((x) => ({ ...x, consistent_case: e.target.checked }))}
          className="h-4 w-4 accent-teal-700"
        />
        Same spelling
      </label>
      <input
        type="text"
        aria-label={`Allowed values for ${column}, separated by commas`}
        defaultValue={(f.allowed_values ?? []).join(", ")}
        placeholder="Allowed values, e.g. Active, Inactive"
        onChange={(e) => onChange((x) => ({ ...x, allowed_values: parseAllowed(e.target.value) }))}
        className={`${control} w-56`}
      />
    </div>
  );
}
