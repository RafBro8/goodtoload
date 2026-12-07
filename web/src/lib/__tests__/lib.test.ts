import { describe, it, expect } from "vitest";
import { countBy, filterIssues, marksFor, NO_FILTERS, sortIssues } from "../analysis";
import { humanize, isCustomRule, ruleInfo } from "../rules";
import { reportName } from "../download";
import type { Issue } from "../types";

const issue = (o: Partial<Issue>): Issue => ({
  dataset: "customers",
  rule: "required_value",
  message: "Field 'email' is required.",
  severity: "HIGH",
  row_number: 4,
  field: "email",
  actual_value: null,
  ...o,
});

const ISSUES: Issue[] = [
  issue({}),
  issue({ rule: "primary_key_unique", severity: "CRITICAL", row_number: 5, field: "customer_id", actual_value: "CUST-003", message: "Duplicate primary key 'CUST-003' also appears on row 4." }),
  issue({ dataset: "orders", rule: "relationship_exists", severity: "CRITICAL", row_number: 3, field: "customer_id", actual_value: "CUST-999", message: "Value 'CUST-999' does not exist in customers.customer_id." }),
  issue({ dataset: "orders", rule: "paid_orders_have_captured_payment", severity: "CRITICAL", row_number: 3, field: null, message: "Expected matching payments record." }),
];

describe("rule names", () => {
  it("gives every built-in rule a plain title", () => {
    expect(ruleInfo("relationship_exists").title).toBe("Broken link");
    expect(ruleInfo("primary_key_unique").title).toBe("Duplicate ID");
    expect(ruleInfo("not_future").title).toBe("Date in the future");
  });

  it("turns a custom business rule's name into words", () => {
    expect(humanize("paid_orders_have_captured_payment")).toBe("Paid orders have captured payment");
    expect(ruleInfo("order_total_matches_items").title).toBe("Order total matches items");
    expect(isCustomRule("order_total_matches_items")).toBe(true);
    expect(isCustomRule("min_value")).toBe(false);
  });
});

describe("filterIssues and sortIssues", () => {
  it("filters by severity, file and problem type together", () => {
    expect(filterIssues(ISSUES, { ...NO_FILTERS, severity: "CRITICAL" })).toHaveLength(3);
    expect(filterIssues(ISSUES, { ...NO_FILTERS, severity: "CRITICAL", dataset: "orders" })).toHaveLength(2);
    expect(filterIssues(ISSUES, { ...NO_FILTERS, rule: "relationship_exists" })).toHaveLength(1);
  });

  it("searches values, columns, messages and plain titles", () => {
    expect(filterIssues(ISSUES, { ...NO_FILTERS, query: "cust-999" })).toHaveLength(1);
    expect(filterIssues(ISSUES, { ...NO_FILTERS, query: "broken link" })).toHaveLength(1);
    expect(filterIssues(ISSUES, { ...NO_FILTERS, query: "email" })).toHaveLength(1);
  });

  it("puts the worst first, then by file and row", () => {
    expect(sortIssues(ISSUES).map((i) => `${i.severity}:${i.dataset}:${i.row_number}`)).toEqual([
      "CRITICAL:customers:5",
      "CRITICAL:orders:3",
      "CRITICAL:orders:3",
      "HIGH:customers:4",
    ]);
  });

  it("counts biggest first", () => {
    expect(countBy(ISSUES, (i) => i.dataset)).toEqual([
      ["customers", 2],
      ["orders", 2],
    ]);
  });
});

describe("marksFor", () => {
  it("marks cells for issues with a column, and whole rows for the rest", () => {
    const m = marksFor(ISSUES, "orders");
    expect(m.cells.get("3:customer_id")?.[0].rule).toBe("relationship_exists");
    expect(m.rows.get(3)?.[0].rule).toBe("paid_orders_have_captured_payment");
    expect(m.rowSeverity.get(3)).toBe("CRITICAL");
    expect(marksFor(ISSUES, "customers").rowSeverity.get(4)).toBe("HIGH");
  });
});

describe("reportName", () => {
  it("makes a tidy file name from the sample and the date", () => {
    expect(reportName("Messy store data", new Date("2026-11-28T10:00:00Z"))).toBe("goodtoload-messy-store-data-2026-11-28");
  });
});

describe("datasetNoun", () => {
  it("calls workbook sheets sheets, and a mix files and sheets", async () => {
    const { datasetNoun } = await import("../analysis");
    expect(datasetNoun({ a: {}, b: {} }).many).toBe("files");
    expect(datasetNoun({ a: { sheet: "Products" }, b: { sheet: "Staff" } }).label).toBe("Sheets checked");
    expect(datasetNoun({ a: {}, b: { sheet: "Staff" } }).many).toBe("files and sheets");
  });
});

describe("diffIssues", () => {
  it("names the problems a rule change removed and added, counting repeats", async () => {
    const { diffIssues } = await import("../analysis");
    const issue = (rule: string, row: number, value = "x") =>
      ({ dataset: "customers", rule, message: "", severity: "HIGH", row_number: row, field: "status", actual_value: value }) as Issue;
    const before = [issue("allowed_values", 5, "UNKNOWN"), issue("extra_spaces", 2), issue("extra_spaces", 2)];
    const after = [issue("extra_spaces", 2), issue("required_value", 7)];

    const change = diffIssues(before, after);

    expect(change.removed.map((i) => i.rule)).toEqual(["allowed_values", "extra_spaces"]);
    expect(change.added.map((i) => i.rule)).toEqual(["required_value"]);
    expect([change.before, change.after]).toEqual([3, 2]);
  });
});
