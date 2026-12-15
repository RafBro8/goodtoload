import { useId, type ReactNode } from "react";
import { SEVERITY_LABEL, SEVERITY_MEANING } from "../lib/rules";
import type { Severity } from "../lib/types";

/** The GoodToLoad mark: a shield with a check. Same drawing as public/favicon.svg. */
export function Logo({ className = "h-8 w-8" }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#14b8a6" />
          <stop offset="1" stopColor="#0f766e" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${id})`} />
      <path d="M32 12l16 6v12c0 10.5-6.7 18.6-16 22-9.3-3.4-16-11.5-16-22V18z" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinejoin="round" />
      <path d="M24.5 32.5l5 5 10-10.5" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Tailwind classes per severity, in one place so every badge, dot and cell agrees. */
export const SEVERITY_STYLE: Record<Severity, { badge: string; dot: string; cell: string; bar: string }> = {
  CRITICAL: { badge: "bg-rose-50 text-rose-700 ring-rose-200", dot: "bg-rose-500", cell: "bg-rose-50 ring-rose-300", bar: "bg-rose-500" },
  HIGH: { badge: "bg-amber-50 text-amber-800 ring-amber-200", dot: "bg-amber-500", cell: "bg-amber-50 ring-amber-300", bar: "bg-amber-500" },
  MEDIUM: { badge: "bg-yellow-50 text-yellow-800 ring-yellow-200", dot: "bg-yellow-400", cell: "bg-yellow-50 ring-yellow-300", bar: "bg-yellow-400" },
  LOW: { badge: "bg-sky-50 text-sky-700 ring-sky-200", dot: "bg-sky-500", cell: "bg-sky-50 ring-sky-300", bar: "bg-sky-500" },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      title={SEVERITY_MEANING[severity]}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${SEVERITY_STYLE[severity].badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${SEVERITY_STYLE[severity].dot}`} aria-hidden="true" />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/80 ${className}`}>{children}</div>;
}

/** A score from 0 to 100 as a ring, coloured by how good it is. While checks
 * are still waiting for an answer it stays amber: a 100 is not a pass yet. */
export function ScoreRing({ score, size = 112, pending = false }: { score: number; size?: number; pending?: boolean }) {
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const tone = pending ? "text-amber-500" : score >= 90 ? "text-emerald-500" : score >= 70 ? "text-amber-500" : "text-rose-500";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-slate-100" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - Math.max(0, Math.min(100, score)) / 100)}
          className={`stroke-current ${tone} transition-[stroke-dashoffset] duration-700 ease-out`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-extrabold tracking-tight text-slate-900">{Math.round(score)}</span>
        <span className="text-[11px] font-medium text-slate-500">out of 100</span>
      </div>
    </div>
  );
}
