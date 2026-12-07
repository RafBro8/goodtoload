import { useState } from "react";
import { MessageCircleQuestionMark } from "lucide-react";
import { datasetLabel } from "../../lib/analysis";
import type { Question } from "../../lib/types";
import { Card } from "../ui";

interface Props {
  questions: Question[];
  /** Name the file or sheet in each question, when there is more than one. */
  showDataset: boolean;
  /** Resolves to the problems with the rules, or null once the new results are showing. */
  onAnswer: (yes: Question[], no: Question[]) => Promise<string[] | null>;
}

/**
 * Checks the suggestions left out because a column was too messy to be sure
 * of, asked as yes or no. A yes adds the check and runs the files again.
 */
export function QuickQuestions({ questions, showDataset, onAnswer }: Props) {
  const [answers, setAnswers] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);

  const answered = questions.filter((q) => q.id in answers);
  const yes = answered.filter((q) => answers[q.id]);

  const submit = async () => {
    setBusy(true);
    setProblems([]);
    const result = await onAnswer(
      yes,
      answered.filter((q) => !answers[q.id]),
    );
    setBusy(false);
    if (result) setProblems(result);
    else setAnswers({});
  };

  return (
    <section id="questions" aria-label="Quick questions" className="mt-5 scroll-mt-20">
      <Card className="p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-800">
            <MessageCircleQuestionMark className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-semibold">
              {questions.length === 1 ? "One quick question" : `${questions.length} quick questions`}
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              {questions.length === 1
                ? "This column looks like it has a rule to follow, but too many values break the rule for GoodToLoad to be sure, so it was not checked."
                : "These columns look like they have rules to follow, but too many values break them for GoodToLoad to be sure, so they were not checked."}{" "}
              Your answers decide.
            </p>
          </div>
        </div>

        <ul className="mt-4 divide-y divide-slate-100">
          {questions.map((q) => (
            <li key={q.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <p className="text-sm text-slate-800">
                {showDataset && <span className="mr-1.5 font-semibold">{datasetLabel(q.dataset)}:</span>}
                {q.question}
              </p>
              <div role="group" aria-label={q.question} className="flex shrink-0 gap-1.5">
                {[
                  { value: true, label: "Yes" },
                  { value: false, label: "No" },
                ].map(({ value, label }) => {
                  const on = answers[q.id] === value;
                  return (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={on}
                      disabled={busy}
                      onClick={() => setAnswers((a) => ({ ...a, [q.id]: value }))}
                      className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold ring-1 transition ${
                        on
                          ? value
                            ? "bg-teal-700 text-white ring-teal-700"
                            : "bg-slate-700 text-white ring-slate-700"
                          : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>

        {problems.length > 0 && (
          <div role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-900 ring-1 ring-rose-200">
            {problems.join(" ")}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={submit}
            disabled={busy || answered.length === 0}
            className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Checking..." : yes.length ? "Check again with my answers" : "Save my answers"}
          </button>
          <p className="text-xs text-slate-500">A yes adds the check. A no means the column is fine as it is.</p>
        </div>
      </Card>
    </section>
  );
}
