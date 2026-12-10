import {
  ArrowDown,
  Ban,
  Calculator,
  CalendarX,
  Check,
  Columns3,
  Copy,
  Hash,
  Link2,
  ListChecks,
  Lock,
  Play,
  ShieldCheck,
} from "lucide-react";
import type { ComponentType, CSSProperties } from "react";
import { SAMPLE_FILES, SCENARIOS, type Scenario } from "../lib/scenarios";
import { UploadCard } from "../components/UploadCard";
import { Card } from "../components/ui";
import { DatabaseSection } from "../components/DatabaseSection";
import { NotifySignup } from "../components/NotifySignup";

const CHECKS: { icon: ComponentType<{ className?: string }>; title: string; text: string; tone: string }[] = [
  { icon: Copy, title: "Duplicates", text: "The same customer, product or order listed twice.", tone: "bg-violet-50 text-violet-600 ring-violet-100" },
  { icon: Ban, title: "Missing values", text: "Blank emails, prices or IDs where something must be filled in.", tone: "bg-rose-50 text-rose-600 ring-rose-100" },
  { icon: ListChecks, title: "Unexpected values", text: "Typos and old labels, like DONE where only PAID or SHIPPED belong.", tone: "bg-amber-50 text-amber-600 ring-amber-100" },
  { icon: Hash, title: "Numbers that are not", text: "Negative prices, text in a quantity column, currency signs.", tone: "bg-sky-50 text-sky-600 ring-sky-100" },
  { icon: CalendarX, title: "Impossible dates", text: "Unreadable dates, and sign-ups or orders dated in the future.", tone: "bg-orange-50 text-orange-600 ring-orange-100" },
  { icon: Columns3, title: "Missing columns", text: "An export that left out a column you need.", tone: "bg-indigo-50 text-indigo-600 ring-indigo-100" },
  { icon: Link2, title: "Broken links between files", text: "An order for a customer who does not exist, a payment for no order.", tone: "bg-teal-50 text-teal-600 ring-teal-100" },
  { icon: Calculator, title: "Totals that do not add up", text: "Order totals that do not match their items, paid orders with no payment.", tone: "bg-emerald-50 text-emerald-600 ring-emerald-100" },
];

const STEPS = [
  { title: "Bring your files", text: "CSV exports from a store, CRM, booking system or spreadsheet. Several files at once is fine: that is how broken links get caught." },
  { title: "Say what good looks like", text: "Which columns must be there, what counts as a valid value, how the files connect. Plain rules, written once." },
  { title: "Get a clear answer", text: "A score, every problem in plain English with the exact row and cell, and a report you can share." },
];

// ---- Hero background: a faint spreadsheet grid with a few cells being "checked" ----

const CELL = 44; // px, the grid's cell size
const LIT: [col: number, row: number, tone: "rose" | "amber" | "teal", delay: number][] = [
  [-10, 6, "teal", 0.8],
  [-9, 1, "teal", 0],
  [-8, 5, "amber", 2.4],
  [-7, 3, "rose", 1.2],
  [-6, 8, "teal", 3.1],
  [6, 1, "amber", 0.6],
  [6, 8, "amber", 3.6],
  [7, 4, "rose", 2.9],
  [8, 2, "teal", 1.8],
  [9, 6, "teal", 1.1],
  [10, 3, "teal", 2.2],
];
const LIT_TONE = {
  rose: "bg-rose-400/25 ring-rose-400/50",
  amber: "bg-amber-300/30 ring-amber-400/50",
  teal: "bg-teal-400/20 ring-teal-500/40",
};

function HeroGrid() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_80%_70%_at_50%_30%,black_30%,transparent_78%)]">
      <div className="absolute inset-0 bg-[linear-gradient(to_right,rgb(15_23_42/0.07)_1px,transparent_1px),linear-gradient(to_bottom,rgb(15_23_42/0.07)_1px,transparent_1px)] [background-position:center_top] [background-size:44px_44px]" />
      {LIT.map(([col, row, tone, delay]) => (
        <span
          key={`${col}:${row}`}
          className={`absolute rounded-[3px] opacity-0 ring-1 ring-inset ${LIT_TONE[tone]} animate-[cell-check_7s_ease-in-out_infinite]`}
          style={
            {
              // the grid is centred, so its lines fall at 50% - 22px + n * 44px
              left: `calc(50% - ${CELL / 2}px + ${col * CELL + 1}px)`,
              top: row * CELL + 1,
              width: CELL - 1,
              height: CELL - 1,
              animationDelay: `${delay}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

// ---- A small picture of each sample's data, for its card ----

const MINI_COLS = [0.55, 0.85, 0.5, 0.7, 0.4];
const MESSY_FLAGS: Record<string, "rose" | "amber"> = { "0:1": "amber", "1:0": "rose", "2:3": "rose", "3:2": "amber", "3:4": "amber" };

function MiniTable({ messy }: { messy: boolean }) {
  return (
    <div className="relative rounded-xl bg-white/80 p-3 shadow-sm ring-1 ring-slate-900/5 backdrop-blur" aria-hidden="true">
      <div className="grid grid-cols-5 gap-1.5 border-b border-slate-100 pb-2">
        {MINI_COLS.map((w, c) => (
          <span key={c} className="h-2 rounded-full bg-slate-300" style={{ width: `${w * 100}%` }} />
        ))}
      </div>
      <div className="mt-2 space-y-1.5">
        {[0, 1, 2, 3].map((r) => (
          <div key={r} className="grid grid-cols-5 gap-1.5">
            {MINI_COLS.map((w, c) => {
              const flag = messy ? MESSY_FLAGS[`${r}:${c}`] : undefined;
              return (
                <span key={c} className={`flex h-5 items-center rounded-md px-1.5 ${flag === "rose" ? "bg-rose-100 ring-1 ring-rose-300" : flag === "amber" ? "bg-amber-100 ring-1 ring-amber-300" : ""}`}>
                  <span
                    className={`h-1.5 rounded-full ${flag === "rose" ? "bg-rose-400" : flag === "amber" ? "bg-amber-400" : "bg-slate-200"}`}
                    style={{ width: `${Math.max(0.35, w - r * 0.06) * 100}%` }}
                  />
                </span>
              );
            })}
          </div>
        ))}
      </div>
      {!messy && (
        <span className="absolute -top-2.5 -right-2.5 grid h-8 w-8 place-items-center rounded-full bg-emerald-500 text-white shadow-md shadow-emerald-600/30 ring-4 ring-white">
          <Check className="h-4 w-4" strokeWidth={3} />
        </span>
      )}
    </div>
  );
}

export function Home({ onRun, onFiles }: { onRun: (s: Scenario) => void; onFiles: (files: File[]) => void }) {
  return (
    <main>
      {/* Hero: one message, one action */}
      <section className="relative overflow-hidden">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(50rem_26rem_at_50%_-6%,rgba(20,184,166,0.18),transparent),radial-gradient(30rem_20rem_at_85%_20%,rgba(6,182,212,0.08),transparent)]" />
        <HeroGrid />
        <div className="relative mx-auto max-w-3xl px-4 pt-20 pb-20 text-center sm:px-6 md:pt-28 md:pb-24">
          <h1 className="text-4xl font-extrabold tracking-tight text-slate-900 sm:text-5xl lg:text-6xl lg:leading-[1.05]">
            Good To Load
            <span className="block bg-linear-to-r from-teal-700 via-teal-600 to-cyan-600 bg-clip-text pb-1 text-transparent">Data</span>
          </h1>
          <p className="mt-4 text-xl font-semibold text-slate-800 sm:text-2xl">Catch bad data before it costs you.</p>
          <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-slate-600">
            Check your spreadsheets, exports and data files before you upload them. GoodToLoad tells you exactly which row and cell to fix, so bad data never reaches your store, your books or your new system.
          </p>
          <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <a
              href="#samples"
              className="inline-flex items-center gap-2 rounded-xl bg-linear-to-b from-teal-600 to-teal-700 px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-teal-700/30 ring-1 ring-teal-700 transition hover:-translate-y-px hover:shadow-xl hover:shadow-teal-700/35"
            >
              Try it on sample data
              <ArrowDown className="h-4 w-4" aria-hidden="true" />
            </a>
            <a
              href="#your-files"
              className="inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3.5 text-base font-semibold text-teal-800 shadow-sm ring-1 ring-teal-200 transition hover:-translate-y-px hover:bg-teal-50"
            >
              Check your own file
            </a>
          </div>
          <p className="mt-4 text-sm text-slate-500">
            <Lock className="mr-1.5 inline h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />
            Runs in your browser. Your data never leaves your computer.
          </p>
        </div>
      </section>

      {/* Samples: the one place to choose */}
      <section id="samples" className="mx-auto max-w-5xl scroll-mt-20 px-4 pb-24 sm:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Pick a sample to check</h2>
          <p className="mt-2 text-slate-600">Six linked files from a made-up online store, before and after a tidy-up. Open one, then change its rules on the What we checked tab and see which problems appear or disappear.</p>
        </div>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {SCENARIOS.map((s) => {
            const messy = s.tone === "warn";
            return (
              <Card key={s.id} className="group flex flex-col overflow-hidden transition duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-slate-900/5">
                <div className={`px-8 pt-8 pb-6 ${messy ? "bg-linear-to-br from-amber-50 via-orange-50 to-rose-50" : "bg-linear-to-br from-emerald-50 via-teal-50 to-cyan-50"}`}>
                  <div className="transition duration-300 group-hover:scale-[1.02]">
                    <MiniTable messy={messy} />
                  </div>
                </div>
                <div className="flex flex-1 flex-col p-6">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-lg font-semibold">{s.title}</h3>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                        messy ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200"
                      }`}
                    >
                      {messy ? "Has problems" : "All clear"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-sm font-medium text-slate-500">
                    {SAMPLE_FILES.length} linked files · {s.rows} rows
                  </p>
                  <p className="mt-3 flex-1 text-sm leading-relaxed text-slate-600">{s.blurb}</p>
                  <button
                    type="button"
                    onClick={() => onRun(s)}
                    className={`mt-6 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                      messy
                        ? "bg-linear-to-b from-teal-600 to-teal-700 text-white shadow-md shadow-teal-700/20 hover:shadow-lg hover:shadow-teal-700/30"
                        : "bg-white text-teal-800 ring-1 ring-teal-200 hover:bg-teal-50"
                    }`}
                  >
                    <Play className="h-4 w-4" aria-hidden="true" />
                    Check this data
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
        <div id="your-files" className="mt-14 scroll-mt-24">
          <div className="mx-auto mb-6 max-w-2xl text-center">
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Or check your own</h2>
            <p className="mt-2 text-slate-600">No setup and no rules to write: GoodToLoad reads your file and picks the checks that fit it.</p>
          </div>
          <UploadCard onFiles={onFiles} />
        </div>
      </section>

      {/* What it checks */}
      <section id="checks" className="scroll-mt-20 border-y border-slate-200/80 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm font-semibold tracking-wide text-teal-700 uppercase">What it checks</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">The mistakes that quietly break things</h2>
            <p className="mt-3 text-slate-600">Imports, reports and invoices fail on small things. GoodToLoad finds them before they get that far.</p>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {CHECKS.map(({ icon: Icon, title, text, tone }) => (
              <div
                key={title}
                className="flex gap-4 rounded-2xl bg-white p-5 ring-1 ring-slate-200/80 transition duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-slate-900/5 sm:block sm:p-6"
              >
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ring-1 ${tone}`}>
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="font-semibold sm:mt-4">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-slate-600 sm:mt-1.5">{text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How it works: a dark band, for rhythm and to frame the privacy promise */}
      <section id="how" className="relative scroll-mt-16 overflow-hidden bg-slate-950 text-white">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(40rem_24rem_at_15%_0%,rgba(45,212,191,0.18),transparent),radial-gradient(36rem_22rem_at_100%_100%,rgba(6,182,212,0.14),transparent)]" />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-4 py-24 sm:px-6 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <p className="text-sm font-semibold tracking-wide text-teal-300 uppercase">How it works</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">Three steps to data you can trust</h2>
            <p className="mt-3 text-slate-300">The same checks run from the command line and in automated pipelines. This page runs them right here.</p>
            <p className="mt-8 flex items-start gap-3 rounded-2xl bg-teal-400/10 p-5 text-sm leading-relaxed text-teal-50 ring-1 ring-teal-300/20">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-teal-300" aria-hidden="true" />
              Everything runs inside your browser. Files are never uploaded, so customer lists and price sheets stay private.
            </p>
          </div>
          <ol className="grid gap-4">
            {STEPS.map((step, n) => (
              <li key={step.title} className="flex gap-5 rounded-2xl bg-white/[0.04] p-6 ring-1 ring-white/10 backdrop-blur">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-linear-to-br from-teal-300 to-cyan-400 text-sm font-bold text-slate-950 shadow-lg shadow-teal-500/20">
                  {n + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{step.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <DatabaseSection />

      <section className="bg-slate-50 pb-24">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <NotifySignup />
        </div>
      </section>
    </main>
  );
}
