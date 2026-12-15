import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test } from "./cdn-cache";

/**
 * The visitor's journey, end to end, with the real engine.
 *
 * customers-export.csv has ten planted problems; shop.xlsx has three. The
 * numbers below are those plants, so a change in what gets flagged shows up
 * here as a failure rather than as a quietly different result on the site.
 */
const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const CSV = fixture("customers-export.csv");
const XLSX = fixture("shop.xlsx");
/** The CSV as an in-memory file, for uploads that mix it with one (Playwright won't mix paths and buffers). */
const csvFile = () => ({ name: "customers-export.csv", mimeType: "text/csv", buffer: readFileSync(CSV) });

/** The hidden file input behind the drop zone and its Choose files button. */
const fileInput = (page: Page) => page.getByLabel("Choose files to check");

async function upload(page: Page, files: Parameters<ReturnType<typeof fileInput>["setInputFiles"]>[0]) {
  await page.goto("/");
  await fileInput(page).setInputFiles(files);
}

const problems = (page: Page, n: number) => expect(page.getByText(`${n} problems need fixing first`)).toBeVisible();

async function openChecks(page: Page) {
  await page.getByRole("tab", { name: /What we checked/ }).click();
}

test("the messy sample finds its problems and scores its clean rows", async ({ page }) => {
  await page.goto("/?sample=messy");

  await problems(page, 16);
  // 16 problems sit on 9 of the 20 rows: 11 rows are clean.
  await expect(page.getByText("55", { exact: true })).toBeVisible();
});

test("the whole home page is in the HTML, for readers that never run the script", async ({ request }) => {
  const html = await (await request.get("/")).text();
  for (const text of ["Catch bad data before it costs you.", "Pick a sample to check", "Check a live database", "Want automatic weekly checks and alerts?"]) {
    expect(html).toContain(text);
  }
});

for (const [computer, userAgent, tab, other] of [
  ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "Windows", "Mac or Linux"],
  ["a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "Mac or Linux", "Windows"],
] as const) {
  test(`on ${computer}, the page in the HTML is taken over without being redrawn`, async ({ browser }) => {
    const context = await browser.newContext({ userAgent });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", (error) => errors.push(error.message));

    await page.goto("/");
    // The command builder still opens on the visitor's own computer.
    const tabs = page.locator("#databases");
    await expect(tabs.getByRole("tab", { name: tab })).toHaveAttribute("aria-selected", "true");
    // And React is running the page: only it can switch the tab.
    await tabs.getByRole("tab", { name: other }).click();
    await expect(tabs.getByRole("tab", { name: other })).toHaveAttribute("aria-selected", "true");
    expect(errors.filter((e) => /hydrat|did not match/i.test(e))).toEqual([]);
    await context.close();
  });
}

test("checking a file asks no one but the site and the engine's download for anything", async ({ page }) => {
  const hosts = new Set<string>();
  page.on("request", (request) => hosts.add(new URL(request.url()).host));
  await upload(page, CSV);
  await problems(page, 10);
  // The fonts came with the site rather than from a font service.
  expect(await page.evaluate(() => document.fonts.check('16px "Inter Variable"'))).toBe(true);

  const site = new URL(page.url()).host;
  expect([...hosts].filter((host) => host !== site && host !== "cdn.jsdelivr.net")).toEqual([]);
});

test("a semicolon CSV saved by Excel on Windows is read and checked", async ({ page }) => {
  await upload(page, CSV);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("customers-export.csv");
  await problems(page, 10);
  await openChecks(page);
  await expect(page.getByText(/read as semicolon-separated, Windows-1252/)).toBeVisible();
  await expect(page.getByText("Email looks like an email address, where filled in.")).toBeVisible();
});

test("each sheet of a workbook is checked, and empty sheets are skipped", async ({ page }) => {
  await upload(page, XLSX);

  await problems(page, 3);
  await expect(page.getByText("Sheets checked")).toBeVisible();
  await expect(page.getByText(/18 rows in 2 sheets/)).toBeVisible();
});

test("changing a check and running again updates the results", async ({ page }) => {
  await upload(page, CSV);
  await problems(page, 10);

  await openChecks(page);
  await page.getByRole("button", { name: "Edit or add checks" }).click();
  // Allow negative totals: the one "Number too low" problem should go.
  await page.getByLabel("Lowest allowed Total").fill("");
  await page.getByRole("button", { name: "Run with these checks" }).click();

  await problems(page, 9);
  await expect(page.getByText("You have edited these checks.", { exact: false })).toBeVisible();
});

test("problems in your own file come with an offer to fix them, and the links carry nothing about the file", async ({ page }) => {
  await upload(page, CSV);
  await problems(page, 10);

  const offer = page.getByRole("region", { name: "Want us to fix it?" });
  await expect(offer).toBeVisible();
  // Fixed addresses: no file name, count or value rides along in the link.
  await expect(offer.getByRole("link", { name: "Get a fixed quote" })).toHaveAttribute(
    "href",
    "https://goodlookingdigital.com/contact?service=data-health-check&from=goodtoload#quote",
  );
  await expect(offer.getByRole("link", { name: "How it works" })).toHaveAttribute("href", "https://goodlookingdigital.com/services/data-health-check?from=goodtoload");
  // A new tab, so the results here are not lost.
  await expect(offer.getByRole("link", { name: "Get a fixed quote" })).toHaveAttribute("target", "_blank");

  // The made-up samples are not anyone's data to fix.
  await page.goto("/?sample=messy");
  await problems(page, 16);
  await expect(page.getByRole("region", { name: "Want us to fix it?" })).toHaveCount(0);
});

/**
 * Stands in for GLD's /api/notify-me, so a test run never adds to the real
 * list. Answers the CORS preflight too, as GLD does for goodtoload.com.
 */
async function fakeSignups(page: Page, reply: { status: number; body: object }) {
  const sent: unknown[] = [];
  await page.route("https://goodlookingdigital.com/api/notify-me", async (route) => {
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: reply.status, headers, contentType: "application/json", body: JSON.stringify(reply.body) });
  });
  return sent;
}

test("the signup sends the email address and nothing else, and only when asked", async ({ page }) => {
  const sent = await fakeSignups(page, { status: 200, body: { ok: true } });
  await upload(page, CSV);
  await problems(page, 10);

  const box = page.getByRole("region", { name: "Automatic checks" });
  await expect(box).toBeVisible();
  await expect(box.getByText("Only the email address you type is sent")).toBeVisible();
  await expect(box.getByRole("link", { name: "How it is handled" })).toHaveAttribute("href", "https://goodlookingdigital.com/privacy#goodtoload");
  // Checking a file sent nothing.
  expect(sent).toEqual([]);

  await box.getByLabel("Your email address").fill("ana@example.com");
  await box.getByRole("button", { name: "Tell me" }).click();
  await expect(box.getByRole("status")).toContainText("You will hear from us once");
  // The address and the list name. No file name, count or value.
  expect(sent).toEqual([{ email: "ana@example.com", list: "goodtoload-alerts", website: "" }]);
});

test("a signup GLD turns down says why, and can be tried again", async ({ page }) => {
  await fakeSignups(page, { status: 422, body: { ok: false, message: "That does not look like an email address." } });
  await page.goto("/");

  const box = page.getByRole("region", { name: "Automatic checks" });
  await box.getByLabel("Your email address").fill("not-an-address");
  await box.getByRole("button", { name: "Tell me" }).click();
  await expect(box.getByRole("alert")).toHaveText("That does not look like an email address.");
  await expect(box.getByRole("button", { name: "Tell me" })).toBeEnabled();
});

test("a messy column is asked about rather than passed, and a yes checks it", async ({ page }) => {
  // Too messy for the suggestions to be sure of: no check covers these columns.
  const csv = ["customer_id,email,amount", "C-1,ann@example.com,10", "C-1,bob@example,N/A", "C-2,x,ten", "C-2,y,-5", "C-3,z,12", ""].join("\n");
  await upload(page, { name: "payments.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

  await expect(page.getByText("Good to load once you confirm the checks")).toBeVisible();
  await expect(page.getByText(/Not checked yet: whether every customer_id is different/)).toBeVisible();
  await expect(page.getByText("Nothing to fix so far")).toBeVisible();
  await expect(page.getByText(/This data is ready to import\./)).toHaveCount(0);

  await page.getByRole("group", { name: "customer_id C-1 appears 2 times, and 1 other value repeats. Should every customer_id be different, one per row?" }).getByRole("button", { name: "Yes" }).click();
  await page.getByRole("group", { name: /Should every email be a real email address/ }).getByRole("button", { name: "Yes" }).click();
  await page.getByRole("group", { name: "Should amount always be a number, and never negative?" }).getByRole("button", { name: "No" }).click();
  await page.getByRole("button", { name: "Check again with my answers" }).click();

  // Two repeated IDs and four bad emails; amount was answered no, so it stays unchecked and unasked.
  await expect(page.getByText("Not good to load yet")).toBeVisible();
  await problems(page, 6);
  await expect(page.getByText("Your answers: 6 more problems (0 → 6).")).toBeVisible();
  await expect(page.getByRole("region", { name: "Quick questions" })).toHaveCount(0);
});

test("two rows with the same ID are never called ready to import", async ({ page }) => {
  const csv = ["customer_id,name", "C1,Ann", "C1,Bob", ""].join("\n");
  await upload(page, { name: "customers.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });

  await expect(page.getByText("Good to load once you confirm the checks")).toBeVisible();
  await expect(page.getByText("Good to load", { exact: true })).toHaveCount(0);
  const question = page.getByRole("group", { name: "customer_id C1 appears 2 times. Should every customer_id be different, one per row?" });
  await expect(question).toBeVisible();

  // The downloaded report says the same: not every check has run.
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Report" }).click()]);
  const html = readFileSync(await download.path(), "utf-8");
  expect(html).toContain("Not every check has run yet.");
  expect(html).toContain("Still to confirm: whether every customer_id is different.");

  await question.getByRole("button", { name: "Yes" }).click();
  await page.getByRole("button", { name: "Check again with my answers" }).click();
  await expect(page.getByText("Not good to load yet")).toBeVisible();
  await expect(page.getByText("1 problem needs fixing first.", { exact: false })).toBeVisible();
});

test("sheets can be linked and totals checked without writing a rules file", async ({ page }) => {
  // Nothing in bakery.xlsx says its sheets are linked, so out of the box
  // neither the made-up customer nor the wrong total is flagged.
  await upload(page, fixture("bakery.xlsx"));
  await expect(page.getByText("Sheets checked")).toBeVisible();
  await openChecks(page);
  await page.getByRole("button", { name: "Edit or add checks" }).click();

  const link = page.getByLabel(/Where every customer_id in .*orders must exist/i);
  const customers = await link.locator("option", { hasText: /customers · customer_id/i }).getAttribute("value");
  await link.selectOption(customers!);
  // The first guess is the usual one: line_total from quantity and unit_price.
  await page.getByRole("button", { name: /Add a calculation to .*orders/i }).click();
  await expect(page.getByLabel(/Column to check, calculation 1 in .*orders/i)).toHaveValue("line_total");
  await expect(page.getByLabel(/Sign, calculation 1/)).toHaveValue("*");
  await page.getByRole("button", { name: "Run with these checks" }).click();

  await expect(page.getByText(/Your change: 2 more problems/)).toBeVisible();
  await expect(page.getByText("line_total equals quantity × unit_price, to the cent.")).toBeVisible();
  await expect(page.getByText(/Every customer_id points to a real row in .*customers \(by customer_id\)\./i)).toBeVisible();
});

test("a mistake in the rules is explained, not crashed on", async ({ page }) => {
  await upload(page, CSV);
  await problems(page, 10);

  await openChecks(page);
  await page.getByRole("button", { name: "Edit or add checks" }).click();
  await page.getByRole("tab", { name: /Rules file/ }).click();
  const yaml = page.getByLabel("Rules file");
  await yaml.fill((await yaml.inputValue()).replace("type: decimal", "type: money"));
  await page.getByRole("button", { name: "Run with these checks" }).click();

  await expect(page.getByRole("alert")).toContainText("type 'money' is not one GoodToLoad knows");
  // Still on the editor, with the visitor's text intact.
  await expect(yaml).toHaveValue(/type: money/);
});

test("a saved rules file runs exactly its own checks", async ({ page }) => {
  const rules = [
    "datasets:",
    "  customers:",
    "    source: data/customers-export.csv", // a different folder: matched by file name
    "    primary_key: Customer ID",
    "    fields:",
    "      Status:",
    "        allowed_values: [Active, Inactive]",
  ].join("\n");
  await upload(page, [csvFile(), { name: "my-rules.yml", mimeType: "text/yaml", buffer: Buffer.from(rules) }]);

  // two duplicate IDs, "active" not allowed, and the always-on misaligned row
  await problems(page, 4);
  await openChecks(page);
  await expect(page.getByText("These checks came from the rules file you dropped in with your data.")).toBeVisible();
});

test("a rules file that needs a file you did not add says which", async ({ page }) => {
  const rules = "datasets:\n  orders:\n    source: orders.csv\n";
  await upload(page, [csvFile(), { name: "rules.yml", mimeType: "text/yaml", buffer: Buffer.from(rules) }]);

  await expect(page.getByRole("alertdialog")).toContainText("the rules expect a file called orders.csv");
});

test("an old .xls gets advice before anything runs", async ({ page }) => {
  await upload(page, { name: "prices.xls", mimeType: "application/vnd.ms-excel", buffer: readFileSync(CSV) });

  await expect(page.getByRole("alert")).toContainText("save it as .xlsx");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("asks to choose a file rather than drop one, and nothing scrolls sideways", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("Choose your data file")).toBeVisible();
    await expect(page.getByText("Drop your data file here")).toBeHidden();

    await fileInput(page).setInputFiles(CSV);
    await problems(page, 10);
    await openChecks(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, "the page scrolls sideways by this many pixels").toBe(0);
  });
});

test("changing a sample's rules shows which problems that changes, and can be undone", async ({ page }) => {
  await page.goto("/?sample=messy");
  await problems(page, 16);

  await openChecks(page);
  await expect(page.getByText("The data stays the same", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Change the rules" }).click();
  await page.getByRole("tab", { name: /Rules file/ }).click();
  // The sample's own file, comments and all: allow UNKNOWN as a customer status.
  const yaml = page.getByLabel("Rules file");
  const original = await yaml.inputValue();
  expect(original).toContain("reconciliation_rules:");
  await yaml.fill(original.replace("          - INACTIVE", "          - INACTIVE\n          - UNKNOWN"));
  await page.getByRole("button", { name: "Run with these checks" }).click();

  await problems(page, 15);
  await expect(page.getByText("You have changed this sample's rules.", { exact: false })).toBeVisible();
  // ...and says exactly which problem the change took away.
  const summary = page.getByRole("status").filter({ hasText: "Your change" });
  await expect(summary).toContainText("Your change: 1 fewer problem (16 → 15).");
  await expect(summary).toContainText("No longer flagged");
  await expect(summary).toContainText('Customers, row 5, status "UNKNOWN": Unexpected value');

  await page.getByRole("button", { name: "Back to the sample's rules" }).click();
  await problems(page, 16);
});

test("cells pasted from a spreadsheet are checked like a file", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Paste cells instead" }).click();
  // What Excel and Google Sheets put on the clipboard: tab-separated rows.
  await page
    .getByLabel("Paste cells from a spreadsheet")
    .fill(["Customer ID\tName\tStatus", "C-1\tAna\tActive", "C-2\tBob\tActive", "C-2\tCy\tActive", "C-4\tDi\tInactive", "C-5\tEd\tActive"].join("\n"));
  await page.getByRole("button", { name: "Check pasted data" }).click();

  await expect(page.getByText("1 problem needs fixing first")).toBeVisible();
  await openChecks(page);
  await expect(page.getByText(/read as tab-separated/)).toBeVisible();
});

test("a JSON store export is read with its nested fields", async ({ page }) => {
  await upload(page, fixture("orders.json"));

  // a bad email, a repeated id, a negative total and a town spelled two ways
  await problems(page, 4);
  await openChecks(page);
  await expect(page.getByText(/read as JSON, records under 'orders'/)).toBeVisible();
  await expect(page.getByText("customer.town is spelled the same way each time, where filled in.")).toBeVisible();
});

test("a SQLite database is checked table by table, links included", async ({ page }) => {
  await upload(page, fixture("shop.db"));

  await expect(page.getByText("1 problem needs fixing first")).toBeVisible();
  await expect(page.getByText("Tables checked")).toBeVisible();
  // Order C belongs to customer 9, who doesn't exist: the database's own
  // foreign key is what finds it.
  await expect(page.getByText("Broken link").first()).toBeVisible();
  await openChecks(page);
  await expect(page.getByText("Every customer_id points to a real row in shop customers (by id).")).toBeVisible();
});

test("the database section writes the command, and nothing typed leaves the page", async ({ page }) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url() + " " + (request.postData() ?? "")));
  await page.goto("/#databases");

  const section = page.locator("#databases");
  await expect(section.getByText("Fill in the host, database name and user name")).toBeVisible();
  await section.getByRole("radio", { name: "MySQL, MariaDB" }).click();
  await section.getByLabel("Host", { exact: true }).fill("db.acme-internal.test");
  await section.getByLabel("Database name").fill("orders_live");
  await section.getByLabel("User name").fill("auditor");
  await section.getByLabel("Tables (optional)").fill("orders, customers");
  await section.getByLabel(/encrypted connection/).check();

  await section.getByRole("tab", { name: "Mac or Linux" }).click();
  await expect(section.getByText(/python -m goodtoload connect/)).toContainText(
    '"mysql://auditor@db.acme-internal.test/orders_live?ssl-mode=REQUIRED" --tables orders,customers',
  );
  await expect(section.getByText(/goodtoload\[mysql\]/).first()).toBeVisible();
  // Checking the certificate is offered only once the connection is encrypted.
  await section.getByLabel(/encrypted connection/).uncheck();
  await expect(section.getByLabel(/server.s certificate/)).toBeHidden();
  await section.getByLabel(/encrypted connection/).check();
  await section.getByLabel(/server.s certificate/).check();
  await expect(section.getByText(/python -m goodtoload connect/)).toContainText("orders_live?ssl-mode=VERIFY_IDENTITY");
  await section.getByLabel(/server.s certificate/).uncheck();
  // Windows uses python.org's Python, which Smart App Control lets run.
  await section.getByRole("tab", { name: "Windows" }).click();
  await expect(section.getByText("winget install -e --id Python.Python.3.12")).toBeVisible();
  await expect(section.getByText('py -m pip install --user "goodtoload[mysql]"')).toBeVisible();
  await expect(section.getByText(/^py -m goodtoload connect "mysql:/)).toBeVisible();
  // A table name that would break the command is flagged, and no command is offered.
  await section.getByLabel("Tables (optional)").fill("orders; drop table x");
  await expect(section.getByText(/is not a table name/)).toBeVisible();
  await expect(section.getByRole("button", { name: "Copy the check command" })).toBeHidden();

  expect(requested.filter((r) => r.includes("acme-internal") || r.includes("auditor")), "requests carrying what was typed").toEqual([]);
});

test("the example database check is a real report, with its broken links explained", async ({ page, context }) => {
  await page.goto("/#databases");
  const [report] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: /See an example database check/ }).click()]);
  await report.waitForLoadState();
  await expect(report).toHaveURL(/\/examples\/database-check\.html$/);
  await expect(report.getByText("This is an example.")).toBeVisible();
  await expect(report.getByRole("heading", { level: 1 })).toHaveText("Audit status: FAILED");
  await expect(report.getByText("Value 'C099' does not exist in customers.customer_id.")).toBeVisible();
  await expect(report.getByText("Value 'COF-09' does not exist in products.sku.")).toBeVisible();
  await report.getByRole("link", { name: /Check your own database/ }).click();
  await expect(report.locator("#databases")).toBeVisible();
});
