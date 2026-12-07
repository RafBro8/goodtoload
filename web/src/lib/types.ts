/** The engine's severities, worst first. */
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

/** One problem the engine found. Shape of DataIssue in src/goodtoload/engine.py. */
export interface Issue {
  dataset: string;
  rule: string;
  message: string;
  severity: Severity;
  /** The spreadsheet row, counting the header as row 1 (so the first data row is 2). */
  row_number: number | null;
  field: string | null;
  actual_value: string | null;
}

/** The engine's JSON report (to_report_dict in src/goodtoload/reporting.py). */
export interface Report {
  generatedAt: string;
  status: "PASSED" | "FAILED";
  qualityScore: number;
  datasetCount: number;
  rowsChecked: number;
  issueCount: number;
  severityCounts: Partial<Record<Severity, number>>;
  datasetIssueCounts: Record<string, number>;
  ruleIssueCounts: Record<string, number>;
  issues: Issue[];
}

export interface Dataset {
  source: string;
  /** The sheet, for a dataset read from an Excel workbook. */
  sheet?: string;
  /** The table, for a dataset read from a SQLite database or one list in a JSON file. */
  table?: string;
  /** How the file was read, e.g. "semicolon-separated, Windows-1252". */
  readAs: string;
  columns: string[];
  /** Data rows only; rows[0] is spreadsheet row 2. */
  rows: string[][];
}

/** One field's rules, as a rules file (or the engine's suggestions) holds them. */
export interface FieldRules {
  required?: boolean;
  type?: "decimal" | "date" | "email";
  /** strptime format for a date, e.g. "%m/%d/%Y". */
  format?: string;
  min?: number;
  not_future?: boolean;
  allowed_values?: string[];
  trim?: boolean;
  consistent_case?: boolean;
}

export interface DatasetRules {
  source: string;
  sheet?: string;
  table?: string;
  primary_key?: string;
  unique_rows?: boolean;
  fields?: Record<string, FieldRules>;
  /** Kept as written; the form editor doesn't touch these. */
  required_columns?: string[];
  relationships?: Relationship[];
  row_rules?: RowRule[];
}

/** Every value in field must be one of the values in another dataset's column. */
export interface Relationship {
  field: string;
  references: { dataset: string; field: string };
  severity?: Severity;
}

/**
 * A check on each row: field must equal a fixed value, or a calculation of
 * two other columns ("quantity * unit_price"), optionally only on rows that
 * match when.
 */
export interface RowRule {
  name: string;
  field: string;
  must_equal?: string | number;
  calculation?: string;
  when?: { field: string; equals?: string | number; in?: (string | number)[] };
  severity?: Severity;
}

/** A rules config: what the engine checked. */
export interface RulesConfig {
  datasets: Record<string, DatasetRules>;
  reconciliation_rules?: unknown[];
}

/** Everything one audit run produces. */
export interface AuditOutcome {
  report: Report;
  /** The engine's own HTML report, for download. */
  html: string;
  datasets: Record<string, Dataset>;
  /** How many individual checks the rules describe. */
  checkCount: number;
  /** For a visitor's own files: the rules that ran, and as a YAML file. */
  rules?: RulesConfig;
  rulesYaml?: string;
  /** Where those rules came from. */
  rulesOrigin?: "suggested" | "custom" | "file" | "sample" | "sample-edited";
  /** For a visitor's own files: checks the rules leave out, asked as yes/no. */
  questions?: Question[];
  durationMs: number;
}

/**
 * A check the suggestions could not decide on their own, because the column
 * was too messy to be sure, asked instead. A yes applies the patch.
 */
export interface Question {
  /** Stable across runs, so a "no" stays answered. */
  id: string;
  dataset: string;
  column: string;
  /** The sentence to ask, e.g. "Should every customer_id be different, one per row?" */
  question: string;
  /** The same as a phrase, for "Not checked yet: ...". */
  notChecked: string;
  patch: { primary_key: string } | { field: FieldRules };
}
