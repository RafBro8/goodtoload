import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IssueList } from "../results/IssueList";
import { IssueDrawer } from "../results/IssueDrawer";
import { DataView } from "../results/DataView";
import { reportWithPending } from "../../pages/Results";
import { NO_FILTERS, type IssueFilters } from "../../lib/analysis";
import type { Dataset, Issue } from "../../lib/types";

const ISSUES: Issue[] = [
  { dataset: "customers", rule: "primary_key_unique", message: "Duplicate primary key 'CUST-003' also appears on row 4.", severity: "CRITICAL", row_number: 5, field: "customer_id", actual_value: "CUST-003" },
  { dataset: "customers", rule: "required_value", message: "Field 'email' is required.", severity: "HIGH", row_number: 4, field: "email", actual_value: null },
  { dataset: "customers", rule: "not_future", message: "Date '2035-01-01' cannot be in the future.", severity: "HIGH", row_number: 5, field: "created_at", actual_value: "2035-01-01" },
];

const DATASETS: Record<string, Dataset> = {
  customers: {
    source: "data/customers.csv",
    readAs: "comma-separated, UTF-8",
    columns: ["customer_id", "email", "created_at"],
    rows: [
      ["CUST-001", "ava@example.com", "2026-01-12"],
      ["CUST-002", "liam@example.com", "2026-02-03"],
      ["CUST-003", "", "2026-02-17"],
      ["CUST-003", "mia@example.com", "2035-01-01"],
    ],
  },
};

function List({ onSelect = () => {} }: { onSelect?: (i: Issue) => void }) {
  const [filters, setFilters] = useState<IssueFilters>(NO_FILTERS);
  return <IssueList issues={ISSUES} filters={filters} onFilters={setFilters} onSelect={onSelect} />;
}

describe("IssueList", () => {
  it("lists problems worst first with plain titles", () => {
    render(<List />);
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]).getByText("Duplicate ID")).toBeInTheDocument();
    expect(screen.getByText("3 problems, worst first")).toBeInTheDocument();
  });

  it("narrows by severity and search, and clears back", async () => {
    const user = userEvent.setup();
    render(<List />);
    await user.click(screen.getByRole("radio", { name: /High/ }));
    expect(screen.getByText("Showing 2 of 3 problems")).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Search issues" }), "2035");
    expect(screen.getByText("Showing 1 of 3 problems")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Clear filters/ }));
    expect(screen.getByText("3 problems, worst first")).toBeInTheDocument();
  });

  it("celebrates when there is nothing to fix", () => {
    render(<IssueList issues={[]} filters={NO_FILTERS} onFilters={() => {}} onSelect={() => {}} />);
    expect(screen.getByText("Nothing to fix")).toBeInTheDocument();
  });
});

describe("IssueList while checks wait for an answer", () => {
  it("says nothing was found so far, never that the data is ready", () => {
    render(<IssueList issues={[]} pending={1} filters={NO_FILTERS} onFilters={() => {}} onSelect={() => {}} />);
    expect(screen.getByText("Nothing to fix so far")).toBeInTheDocument();
    expect(screen.getByText(/ready to import once you confirm which checks to run/)).toBeInTheDocument();
    expect(screen.queryByText(/This data is ready to import\./)).not.toBeInTheDocument();
  });
});

describe("reportWithPending", () => {
  const q = (notChecked: string) => ({ id: notChecked, dataset: "d", column: "c", question: "?", notChecked, patch: { primary_key: "c" } });
  const html = "<h1>Audit status: PASSED</h1><!--not-checked--><p>rest</p>";

  it("fills the report's slot with the checks still waiting", () => {
    const out = reportWithPending(html, [q("whether every customer_id is different"), q("whether email holds <real> addresses")]);
    expect(out).toContain("Not every check has run yet.");
    expect(out).toContain("Still to confirm: whether every customer_id is different; whether email holds &lt;real&gt; addresses.");
    expect(out).not.toContain("<!--not-checked-->");
  });

  it("leaves the report alone when nothing is waiting", () => {
    expect(reportWithPending(html, [])).toBe(html);
  });
});

describe("IssueDrawer", () => {
  it("explains the problem, how to fix it, and shows the row with the cell marked", async () => {
    const onShow = vi.fn();
    const user = userEvent.setup();
    render(<IssueDrawer issue={ISSUES[0]} issues={ISSUES} datasets={DATASETS} onClose={() => {}} onShowInData={onShow} />);

    expect(screen.getByRole("heading", { name: "Duplicate ID" })).toBeInTheDocument();
    expect(screen.getByText("Keep the correct row and remove or renumber the other.")).toBeInTheDocument();
    // the other problem on the same row is noted too
    expect(screen.getByText("also: date in the future")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Show it in the data/ }));
    expect(onShow).toHaveBeenCalledWith(ISSUES[0]);
  });
});

describe("DataView", () => {
  it("shows the file with spreadsheet row numbers and the problem cells marked", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<DataView datasets={DATASETS} issues={ISSUES} focus={null} onSelect={onSelect} />);

    expect(screen.getByRole("tab", { name: /Customers/ })).toHaveAttribute("aria-selected", "true");
    const futureDate = screen.getByTitle(/Date in the future/);
    expect(futureDate).toHaveTextContent("2035-01-01");
    // the empty email shows as "empty", marked
    expect(screen.getByTitle(/Empty field/)).toHaveTextContent("empty");
    await user.click(futureDate);
    expect(onSelect).toHaveBeenCalledWith(ISSUES[2]);
    expect(screen.getByRole("rowheader", { name: /5/ })).toBeInTheDocument();
  });
});

describe("UploadCard", () => {
  it("passes good files on, and explains a file it cannot take", async () => {
    const { UploadCard } = await import("../UploadCard");
    const onFiles = vi.fn();
    const user = userEvent.setup({ applyAccept: false });
    render(<UploadCard onFiles={onFiles} />);
    const input = screen.getByLabelText("Choose files to check");

    await user.upload(input, new File(["a"], "prices.xls"));
    expect(screen.getByRole("alert")).toHaveTextContent(/save it as \.xlsx/);
    expect(onFiles).not.toHaveBeenCalled();

    const good = new File(["a,b\n1,2\n"], "customers.csv");
    await user.upload(input, good);
    expect(onFiles).toHaveBeenCalledWith([good]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("DataView with a large file", () => {
  it("draws the first rows and every problem row, and says what it skipped", async () => {
    const { ROW_LIMIT } = await import("../results/DataView");
    const rows = Array.from({ length: ROW_LIMIT + 50 }, (_, i) => [`ID-${i}`]);
    const big: Record<string, Dataset> = { big: { source: "big.csv", readAs: "comma-separated, UTF-8", columns: ["id"], rows } };
    // Two data rows past the limit, each with a problem: one about the whole
    // row, one about a single cell. Both kinds must be drawn (the cell kind
    // once wasn't, and only a 100,000-row file showed it).
    const rowProblem = ROW_LIMIT + 10;
    const cellProblem = ROW_LIMIT + 30;
    const issues: Issue[] = [
      { dataset: "big", rule: "duplicate_row", message: "Row is an exact copy.", severity: "HIGH", row_number: rowProblem + 2, field: null, actual_value: null },
      { dataset: "big", rule: "email_format", message: "Bad email.", severity: "HIGH", row_number: cellProblem + 2, field: "id", actual_value: "x" },
    ];

    render(<DataView datasets={big} issues={issues} focus={null} onSelect={() => {}} />);

    expect(screen.getByText(`ID-${ROW_LIMIT - 1}`)).toBeInTheDocument();
    expect(screen.queryByText(`ID-${ROW_LIMIT}`)).not.toBeInTheDocument();
    expect(screen.getByText(`ID-${rowProblem}`)).toBeInTheDocument();
    expect(screen.getByText(`ID-${cellProblem}`)).toBeInTheDocument();
    expect(screen.getByText("10 rows with no problems not shown")).toBeInTheDocument();
    expect(screen.getByText("19 rows with no problems not shown")).toBeInTheDocument();
  });
});

describe("ChecksView", () => {
  it("lists the checks chosen for each file and how it was read", async () => {
    const { ChecksView } = await import("../results/ChecksView");
    render(
      <ChecksView
        rules={{ datasets: { customers: { source: "data/customers.csv", unique_rows: true, fields: { email: { type: "email" } } } } }}
        rulesYaml="datasets: {}"
        origin="suggested"
        onRun={async () => null}
        datasets={DATASETS}
      />,
    );
    expect(screen.getByText("No row is an exact copy of another.")).toBeInTheDocument();
    expect(screen.getByText("email looks like an email address, where filled in.")).toBeInTheDocument();
    expect(screen.getByText(/read as comma-separated, UTF-8/)).toBeInTheDocument();
  });
});

describe("RuleEditor", () => {
  const RULES = {
    datasets: {
      customers: {
        source: "customers.csv",
        primary_key: "customer_id",
        unique_rows: true,
        fields: { email: { trim: true, type: "email" as const }, created_at: { type: "date" as const, not_future: true } },
      },
    },
  };

  it("sends the columns as edited, and stays open to show problems", async () => {
    const { RuleEditor } = await import("../results/RuleEditor");
    const onRun = vi.fn().mockResolvedValueOnce(["customers: the ID column 'x' is not a column in this file."]);
    const user = userEvent.setup();
    render(<RuleEditor rules={RULES} rulesYaml="datasets: {}" datasets={DATASETS} onRun={onRun} onCancel={() => {}} />);

    await user.click(screen.getByLabelText("email must be filled in"));
    await user.selectOptions(screen.getByLabelText("What created_at holds"), "text");
    await user.click(screen.getByRole("button", { name: /Run with these checks/ }));

    expect(JSON.parse(onRun.mock.calls[0][0])).toEqual({
      datasets: {
        customers: {
          source: "customers.csv",
          primary_key: "customer_id",
          unique_rows: true,
          fields: { email: { trim: true, type: "email", required: true } },
        },
      },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("is not a column in this file");
  });

  it("runs the rules file as written in the YAML view", async () => {
    const { RuleEditor } = await import("../results/RuleEditor");
    const onRun = vi.fn().mockResolvedValue(null);
    const user = userEvent.setup();
    render(<RuleEditor rules={RULES} rulesYaml={"datasets:\n  customers:\n    source: customers.csv\n"} datasets={DATASETS} onRun={onRun} onCancel={() => {}} />);

    await user.click(screen.getByRole("tab", { name: /Rules file/ }));
    expect(screen.getByLabelText("Rules file")).toHaveValue("datasets:\n  customers:\n    source: customers.csv\n");
    await user.click(screen.getByRole("button", { name: /Run with these checks/ }));
    expect(onRun).toHaveBeenCalledWith("datasets:\n  customers:\n    source: customers.csv\n");
  });
});

describe("ChecksView for a sample", () => {
  it("invites changing the rules, and offers the way back once they are changed", async () => {
    const { ChecksView } = await import("../results/ChecksView");
    const rules = { datasets: { customers: { source: "data/customers.csv", primary_key: "customer_id" } } };
    const onReset = vi.fn();
    const { rerender } = render(<ChecksView rules={rules} rulesYaml="datasets: {}" origin="sample" onRun={async () => null} datasets={DATASETS} />);

    expect(screen.getByRole("button", { name: "Change the rules" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Back to the sample/ })).not.toBeInTheDocument();

    rerender(<ChecksView rules={rules} rulesYaml="datasets: {}" origin="sample-edited" onRun={async () => null} onReset={onReset} datasets={DATASETS} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Back to the sample's rules" }));
    expect(onReset).toHaveBeenCalled();
  });
});

describe("ChecksView change summary", () => {
  it("says how many problems a change removed or added, and which", async () => {
    const { ChecksView } = await import("../results/ChecksView");
    const removed = ISSUES[2]; // the future date
    render(
      <ChecksView
        rules={{ datasets: { customers: { source: "data/customers.csv" } } }}
        rulesYaml="datasets: {}"
        origin="sample-edited"
        onRun={async () => null}
        datasets={DATASETS}
        change={{ removed: [removed], added: [], before: 3, after: 2 }}
      />,
    );
    expect(screen.getByText("Your change: 1 fewer problem (3 → 2).")).toBeInTheDocument();
    expect(screen.getByText('Customers, row 5, created_at "2035-01-01": Date in the future')).toBeInTheDocument();
  });
});
