import { describe, it, expect } from "vitest";
import {
  applyAnswers,
  calculationOf,
  calculationRule,
  guessCalculation,
  linkKey,
  linkOf,
  parseAllowed,
  parseCalculation,
  tidyField,
  tidyRules,
  withKind,
  withLink,
} from "../ruleEdit";
import { describeChecks } from "../checks";
import { filesTitle, vetFiles } from "../upload";
import type { Question } from "../types";

describe("withKind", () => {
  it("drops the settings that only made sense for the old kind", () => {
    const date = { required: true, type: "date" as const, format: "%m/%d/%Y", not_future: true };
    expect(withKind(date, "decimal")).toEqual({ required: true, type: "decimal" });
    expect(withKind({ type: "decimal", min: 0 }, "text")).toEqual({});
    expect(withKind({ consistent_case: true, trim: true }, "email")).toEqual({ type: "email", trim: true });
  });
});

describe("tidying rules before they run", () => {
  it("keeps only the settings that are switched on", () => {
    expect(tidyField({ required: false, trim: true, allowed_values: [], format: "%Y-%m-%d" })).toEqual({ trim: true });
    expect(tidyField({ required: false })).toBeNull();
    expect(parseAllowed(" Active, Inactive , ,Pending")).toEqual(["Active", "Inactive", "Pending"]);
  });

  it("passes the rules the form does not edit through untouched", () => {
    const relationships = [{ field: "customer_id", references: { dataset: "customers", field: "id" } }];
    const tidy = tidyRules({
      datasets: { orders: { source: "orders.csv", primary_key: "", unique_rows: false, relationships, fields: { notes: { trim: false } } } },
      reconciliation_rules: [{ name: "totals" }],
    });
    expect(tidy).toEqual({ datasets: { orders: { source: "orders.csv", relationships } }, reconciliation_rules: [{ name: "totals" }] });
  });
});

describe("rules files in the drop zone", () => {
  const file = (name: string) => new File(["x"], name);

  it("takes one rules file alongside the data, and leaves it out of the title", () => {
    const files = [file("customers.csv"), file("goodtoload-rules.yml")];
    expect(vetFiles(files).ok).toBe(true);
    expect(filesTitle(files)).toBe("customers.csv");
  });

  it("asks for the data when only rules arrive, and for one rules file at a time", () => {
    expect(vetFiles([file("rules.yml")])).toEqual({ ok: false, message: expect.stringMatching(/together with the data files/) });
    expect(vetFiles([file("a.csv"), file("a.yml"), file("b.yaml")]).ok).toBe(false);
  });
});

describe("links between files", () => {
  const orders = {
    source: "orders.csv",
    relationships: [{ field: "sku", references: { dataset: "products", field: "sku" }, severity: "MEDIUM" as const }],
  };

  it("reads, changes and removes one column's link, leaving the others", () => {
    expect(linkOf(orders, "sku")).toBe(linkKey("products", "sku"));
    expect(linkOf(orders, "customer_id")).toBe("");
    const both = withLink(orders, "customer_id", linkKey("customers", "id"));
    expect(both).toEqual([...orders.relationships, { field: "customer_id", references: { dataset: "customers", field: "id" } }]);
    expect(withLink({ ...orders, relationships: both }, "sku", "")).toEqual([both[1]]);
    // A changed link keeps the severity someone set in the rules file.
    expect(withLink(orders, "sku", linkKey("catalog", "code"))).toEqual([
      { field: "sku", references: { dataset: "catalog", field: "code" }, severity: "MEDIUM" },
    ]);
  });
});

describe("calculations", () => {
  it("reads them the way the engine does", () => {
    expect(parseCalculation("quantity * unit_price")).toEqual({ left: "quantity", op: "*", right: "unit_price" });
    expect(parseCalculation("Unit Cost - Discount")).toEqual({ left: "Unit Cost", op: "-", right: "Discount" });
    expect(parseCalculation("subtotal+tax")).toEqual({ left: "subtotal", op: "+", right: "tax" });
    expect(parseCalculation("quantity")).toBeNull();
  });

  it("shows only the ones that apply to every row", () => {
    expect(calculationOf({ name: "t", field: "total", calculation: "a * b" })).toEqual({ field: "total", left: "a", op: "*", right: "b" });
    expect(calculationOf({ name: "t", field: "total", calculation: "a * b", when: { field: "status", equals: "Paid" } })).toBeNull();
    expect(calculationOf({ name: "t", field: "status", must_equal: "Paid" })).toBeNull();
  });

  it("names a new one after what it checks, and keeps a name chosen by hand", () => {
    const calc = { field: "line_total", left: "quantity", op: "*" as const, right: "unit_price" };
    expect(calculationRule(calc)).toEqual({
      name: "line_total_equals_quantity_times_unit_price",
      field: "line_total",
      calculation: "quantity * unit_price",
    });
    const auto = calculationRule(calc);
    expect(calculationRule({ ...calc, op: "+" }, auto).name).toBe("line_total_equals_quantity_plus_unit_price");
    const mine = { ...auto, name: "totals_add_up" };
    expect(calculationRule({ ...calc, op: "+" }, mine).name).toBe("totals_add_up");
  });

  it("starts a new one from a guess, so no box is empty", () => {
    const rules = { source: "o.csv", fields: { quantity: { type: "decimal" as const }, unit_price: { type: "decimal" as const } } };
    expect(guessCalculation(rules, ["order_id", "quantity", "unit_price", "line_total"])).toEqual({
      field: "line_total",
      left: "quantity",
      op: "*",
      right: "unit_price",
    });
  });

  it("drops emptied lists before the rules run", () => {
    expect(tidyRules({ datasets: { o: { source: "o.csv", relationships: [], row_rules: [] } } })).toEqual({ datasets: { o: { source: "o.csv" } } });
  });
});

describe("describing calculations", () => {
  it("says what adds up, in words", () => {
    const lines = describeChecks({
      source: "o.csv",
      row_rules: [
        { name: "t", field: "line_total", calculation: "quantity * unit_price" },
        { name: "paid", field: "line_total", calculation: "a + b", when: { field: "status", equals: "Paid" } },
        { name: "paid_orders_are_captured", field: "payment", must_equal: "captured" },
      ],
    });
    expect(lines).toContain("line_total equals quantity × unit_price, to the cent.");
    expect(lines).toContain("line_total equals a + b, to the cent, on rows where status is Paid.");
    expect(lines).toContain("Business rule: paid orders are captured.");
  });
});

describe("a calculation guess with no total column", () => {
  it("still picks three different columns", () => {
    const rules = { source: "i.csv", fields: { quantity: { type: "decimal" as const }, unit_price: { type: "decimal" as const } } };
    const guess = guessCalculation(rules, ["order_id", "sku", "quantity", "unit_price"]);
    expect(new Set([guess.field, guess.left, guess.right]).size).toBe(3);
  });
});

describe("applyAnswers", () => {
  const rules = {
    datasets: {
      orders: {
        source: "orders.csv",
        fields: { email: { required: true, consistent_case: true }, price: { type: "decimal" as const } },
      },
    },
  };
  const ask = (column: string, patch: Question["patch"]): Question => ({
    id: column,
    dataset: "orders",
    column,
    question: "",
    notChecked: "",
    patch,
  });

  it("sets the ID column and adds the checks to each column", () => {
    const next = applyAnswers(rules, [
      ask("customer_id", { primary_key: "customer_id" }),
      ask("email", { field: { type: "email" } }),
      ask("price", { field: { min: 0 } }),
      ask("ordered", { field: { type: "date", format: "%m/%d/%Y", not_future: true } }),
    ]);
    const orders = next.datasets.orders;
    expect(orders.primary_key).toBe("customer_id");
    // An email is checked as an email; the spelling check was for categories.
    expect(orders.fields?.email).toEqual({ required: true, type: "email" });
    expect(orders.fields?.price).toEqual({ type: "decimal", min: 0 });
    expect(orders.fields?.ordered).toEqual({ type: "date", format: "%m/%d/%Y", not_future: true });
  });

  it("leaves the rules that ran untouched", () => {
    applyAnswers(rules, [ask("price", { field: { min: 0 } })]);
    expect(rules.datasets.orders.fields.price).toEqual({ type: "decimal" });
  });
});
