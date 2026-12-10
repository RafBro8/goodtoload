import { useId, useState, type FormEvent } from "react";
import { BellRing, Check } from "lucide-react";
import { NOTIFY_LIST, NOTIFY_PRIVACY_URL, NOTIFY_URL } from "../lib/help";
import { Card } from "./ui";

type Status = { state: "idle" | "sending" | "done" } | { state: "error"; message: string };

/**
 * "Tell me if automatic checks happen." The answer is how we find out whether
 * to build them, so the box says exactly what is sent and what happens to it.
 *
 * The one thing on this site that sends anything: the email address typed
 * here, and nothing else. It is a separate form, never filled in from a file,
 * and it sends only when the visitor presses the button.
 */
export function NotifySignup({ className = "" }: { className?: string }) {
  const [status, setStatus] = useState<Status>({ state: "idle" });
  const id = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setStatus({ state: "sending" });
    try {
      const response = await fetch(NOTIFY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          list: NOTIFY_LIST,
          // Hidden from people. Anything typed here is a bot.
          website: String(data.get("website") ?? ""),
        }),
      });
      const reply = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (response.ok && reply.ok) setStatus({ state: "done" });
      else setStatus({ state: "error", message: reply.message ?? "That did not send. Please try again later." });
    } catch {
      setStatus({ state: "error", message: "That did not send. Check your connection and try again." });
    }
  }

  return (
    <section aria-label="Automatic checks" className={className}>
      <Card className="p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-teal-100">
            <BellRing className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Want automatic weekly checks and alerts?</h2>
            <p className="mt-0.5 text-sm text-slate-600">
              We are thinking about checking your data every week and emailing you when something breaks. Leave your email and we will tell you if it
              happens.
            </p>

            {status.state === "done" ? (
              <p role="status" className="mt-4 flex items-center gap-2 text-sm font-semibold text-teal-800">
                <Check className="h-4 w-4" aria-hidden="true" />
                Thank you. You will hear from us once, if it is ready.
              </p>
            ) : (
              <form onSubmit={submit} className="mt-4 flex flex-col gap-2 sm:flex-row" noValidate>
                <label htmlFor={`${id}-email`} className="sr-only">
                  Your email address
                </label>
                <input
                  id={`${id}-email`}
                  name="email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  className="min-w-0 flex-1 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-slate-300 ring-inset placeholder:text-slate-400 focus:ring-2 focus:ring-teal-600 focus:outline-none"
                />
                <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
                <button
                  type="submit"
                  disabled={status.state === "sending"}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60"
                >
                  {status.state === "sending" ? "Sending..." : "Tell me"}
                </button>
              </form>
            )}
            {status.state === "error" && (
              <p role="alert" className="mt-2 text-xs text-rose-600">
                {status.message}
              </p>
            )}

            <p className="mt-3 text-xs text-slate-500">
              Only the email address you type is sent, to Good Looking Digital, and nothing about your files. One email if it happens; if it never does, the
              list is deleted.{" "}
              <a href={NOTIFY_PRIVACY_URL} target="_blank" rel="noopener" className="underline hover:text-teal-700">
                How it is handled
              </a>
            </p>
          </div>
        </div>
      </Card>
    </section>
  );
}
