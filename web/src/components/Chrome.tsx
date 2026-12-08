import { HEALTH_CHECK_URL } from "../lib/help";
import { Github } from "lucide-react";
import { Logo } from "./ui";

export function Header({ onHome }: { onHome: () => void }) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <button type="button" onClick={onHome} className="flex items-center gap-2.5 rounded-lg" aria-label="GoodToLoad home">
          <Logo className="h-8 w-8" />
          <span className="text-lg font-bold tracking-tight">
            GoodTo<span className="text-teal-700">Load</span>
          </span>
        </button>
        <nav className="flex items-center gap-1 text-sm font-medium text-slate-600">
          <a href="#checks" onClick={onHome} className="hidden rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 sm:block">
            What it checks
          </a>
          <a href="#how" onClick={onHome} className="hidden rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 sm:block">
            How it works
          </a>
          <a href="#databases" onClick={onHome} className="hidden rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900 sm:block">
            Databases
          </a>
          <a
            href="https://github.com/RafBro8/goodtoload"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-slate-100 hover:text-slate-900"
          >
            <Github className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Source</span>
          </a>
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>
          <span className="mr-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Demo</span>
          Sample data is made up. Files you check stay in your browser.
        </p>
        <p>
          Designed &amp; Built by{" "}
          <a href="https://goodlookingdigital.com" className="font-semibold text-slate-700 hover:text-teal-700">
            Good Looking Digital
          </a>
          <span aria-hidden="true"> · </span>
          <a href={HEALTH_CHECK_URL} target="_blank" rel="noopener" className="hover:text-teal-700">
            Data fixed for you
          </a>
        </p>
      </div>
    </footer>
  );
}
