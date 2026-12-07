import type { DatasetRules, FieldRules, Question, Relationship, RowRule, RulesConfig } from "./types";

/** What a column holds, as the form offers it. "text" means no type check. */
export type Kind = "text" | "decimal" | "date" | "email";

export const KINDS: { value: Kind; label: string }[] = [
  { value: "text", label: "Any text" },
  { value: "decimal", label: "Number" },
  { value: "date", label: "Date" },
  { value: "email", label: "Email" },
];

export const DATE_FORMATS: { value: string; label: string }[] = [
  { value: "%Y-%m-%d", label: "2026-03-31" },
  { value: "%m/%d/%Y", label: "03/31/2026" },
  { value: "%d/%m/%Y", label: "31/03/2026" },
  { value: "%d.%m.%Y", label: "31.03.2026" },
];

export const kindOf = (f: FieldRules | undefined): Kind => f?.type ?? "text";

/**
 * A field after changing what it holds. Settings that only mean something
 * for the old kind go, so a column switched from date to number doesn't
 * keep a date format the engine would reject.
 */
export function withKind(f: FieldRules, kind: Kind): FieldRules {
  const next: FieldRules = { ...f };
  delete next.type;
  if (kind !== "text") next.type = kind;
  if (kind !== "date") {
    delete next.format;
    delete next.not_future;
  }
  if (kind !== "decimal") delete next.min;
  if (kind !== "text") delete next.consistent_case;
  return next;
}

/** "Active, Inactive , ,Pending" -> ["Active", "Inactive", "Pending"] */
export function parseAllowed(text: string): string[] {
  return text
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

/** A field with the switched-off settings removed, or null if nothing is left. */
export function tidyField(f: FieldRules): FieldRules | null {
  const out: FieldRules = {};
  for (const [key, value] of Object.entries(f) as [keyof FieldRules, unknown][]) {
    if (value === false || value === undefined || value === null || value === "") continue;
    if (Array.isArray(value) && value.length === 0) continue;
    (out as Record<string, unknown>)[key] = value;
  }
  if (out.format === "%Y-%m-%d") delete out.format; // the engine's default
  return Object.keys(out).length ? out : null;
}

// ---------------------------------------------------------------------------
// Links: "every customer_id in orders must exist in customers".

/** Where a column must find its value, as a key from linkKey, or "" for nowhere. */
export function linkOf(rules: DatasetRules, column: string): string {
  const r = rules.relationships?.find((x) => x.field === column);
  return r ? linkKey(r.references.dataset, r.references.field) : "";
}

export const linkKey = (dataset: string, column: string) => JSON.stringify([dataset, column]);

/**
 * The relationships after choosing where a column must exist. Choosing
 * nowhere removes the column's link; a column's other settings, and every
 * other column's links, stay as they were.
 */
export function withLink(rules: DatasetRules, column: string, key: string): Relationship[] {
  const others = (rules.relationships ?? []).filter((r) => r.field !== column);
  if (!key) return others;
  const [dataset, field] = JSON.parse(key) as [string, string];
  const old = rules.relationships?.find((r) => r.field === column);
  return [...others, { ...old, field: column, references: { dataset, field } }];
}

// ---------------------------------------------------------------------------
// Calculations: "line_total must equal quantity × unit_price".

export type Operator = "*" | "+" | "-" | "/";

export const OPERATORS: { value: Operator; label: string; words: string }[] = [
  { value: "*", label: "×", words: "times" },
  { value: "+", label: "+", words: "plus" },
  { value: "-", label: "−", words: "minus" },
  { value: "/", label: "÷", words: "divided by" },
];

export interface Calculation {
  field: string;
  left: string;
  op: Operator;
  right: string;
}

/** The same reading as parse_calculation in the engine. */
export function parseCalculation(text: string): { left: string; op: Operator; right: string } | null {
  const m = /^\s*(.+?)\s+([-+*/])\s+(.+?)\s*$/.exec(text) ?? /^\s*(\w+)\s*([-+*/])\s*(\w+)\s*$/.exec(text);
  return m ? { left: m[1], op: m[2] as Operator, right: m[3] } : null;
}

/** A row rule the form can show: a calculation that applies to every row. */
export function calculationOf(rule: RowRule): Calculation | null {
  if (typeof rule.calculation !== "string" || rule.when) return null;
  const parsed = parseCalculation(rule.calculation);
  return parsed && { field: rule.field, ...parsed };
}

/** "line_total_equals_quantity_times_unit_price": what the problem list calls it. */
export function calculationName({ field, left, op, right }: Calculation): string {
  const words = OPERATORS.find((o) => o.value === op)?.words ?? op;
  return `${field} equals ${left} ${words} ${right}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/** A calculation as a row rule, keeping a name someone chose by hand. */
export function calculationRule(c: Calculation, old?: RowRule): RowRule {
  const oldCalc = old && calculationOf(old);
  const named = old && oldCalc && old.name !== calculationName(oldCalc);
  return { ...old, name: named ? old.name : calculationName(c), field: c.field, calculation: `${c.left} ${c.op} ${c.right}` };
}

/**
 * A first guess for a new calculation, so every box starts filled in:
 * a column that sounds like a total, worked out from two other numbers.
 */
export function guessCalculation(rules: DatasetRules, columns: string[]): Calculation {
  const numbers = columns.filter((c) => rules.fields?.[c]?.type === "decimal");
  const field = [...columns].reverse().find((c) => /total|amount|sum/i.test(c)) ?? numbers.at(-1) ?? columns.at(-1) ?? "";
  // Number columns first, then any other, never the same column twice
  // while there are others to pick from.
  const rest = [...new Set([...numbers, ...columns])].filter((c) => c !== field);
  return { field, left: rest[0] ?? field, op: "*", right: rest[1] ?? rest[0] ?? field };
}

/**
 * The rules as the engine should receive them: switched-off settings and
 * empty columns dropped, everything the form doesn't edit (relationships,
 * row rules, reconciliation) passed through untouched.
 */
export function tidyRules(rules: RulesConfig): RulesConfig {
  const datasets: RulesConfig["datasets"] = {};
  for (const [name, d] of Object.entries(rules.datasets)) {
    const fields: Record<string, FieldRules> = {};
    for (const [column, f] of Object.entries(d.fields ?? {})) {
      const tidy = tidyField(f);
      if (tidy) fields[column] = tidy;
    }
    const next: DatasetRules = { ...d, fields };
    if (!next.primary_key) delete next.primary_key;
    if (!next.unique_rows) delete next.unique_rows;
    if (!Object.keys(fields).length) delete next.fields;
    if (!next.relationships?.length) delete next.relationships;
    if (!next.row_rules?.length) delete next.row_rules;
    datasets[name] = next;
  }
  return { ...rules, datasets };
}

/** A deep copy, so editing the form never changes the rules that last ran. */
export const cloneRules = (rules: RulesConfig): RulesConfig => JSON.parse(JSON.stringify(rules)) as RulesConfig;

/**
 * The rules with every "yes" applied: a question either names the column that
 * identifies each row, or adds checks to one column. A type change goes
 * through withKind, so settings that only fit the old type are dropped.
 */
export function applyAnswers(rules: RulesConfig, yes: Question[]): RulesConfig {
  const next = cloneRules(rules);
  for (const q of yes) {
    const dataset = next.datasets[q.dataset];
    if (!dataset) continue;
    if ("primary_key" in q.patch) {
      dataset.primary_key = q.patch.primary_key;
      continue;
    }
    const fields = (dataset.fields ??= {});
    const current = fields[q.column] ?? {};
    const retyped = q.patch.field.type ? withKind(current, q.patch.field.type) : current;
    fields[q.column] = { ...retyped, ...q.patch.field };
  }
  return next;
}
