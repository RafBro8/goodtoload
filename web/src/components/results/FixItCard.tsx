import { Wrench } from "lucide-react";
import { FIX_IT_QUOTE_URL, HEALTH_CHECK_URL } from "../../lib/help";
import { Card } from "../ui";

/**
 * For visitors whose own files have problems: an offer to have them fixed.
 * Links open in a new tab, because these results live only in this page and
 * leaving it would lose them.
 */
export function FixItCard() {
  return (
    <section aria-label="Want us to fix it?" className="mt-5">
      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-100">
            <Wrench className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="font-semibold">Want us to fix it?</h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Good Looking Digital can clean this up and hand back files ready to load. Fixed quote within one business day.
            </p>
            <p className="mt-1 text-xs text-slate-500">The links open our website. Nothing about your files is sent.</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <a
            href={FIX_IT_QUOTE_URL}
            target="_blank"
            rel="noopener"
            className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800"
          >
            Get a fixed quote
          </a>
          <a
            href={HEALTH_CHECK_URL}
            target="_blank"
            rel="noopener"
            className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
          >
            How it works
          </a>
        </div>
      </Card>
    </section>
  );
}
