"use client";

import type { ReactNode } from "react";
import { timeAgo } from "@/lib/format";

const STATUS_STYLES: Record<string, string> = {
  pending: "bg-amber-50 text-amber-800",
  approved: "bg-emerald-50 text-emerald-800",
  declined: "bg-stone-100 text-stone-600",
  cancelled: "bg-stone-100 text-stone-600",
  returned: "bg-sky-50 text-sky-800",
  overdue: "bg-red-50 text-red-700",
  available: "bg-emerald-50 text-emerald-800",
  on_loan: "bg-amber-50 text-amber-800",
};

export function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[tone] ?? "bg-stone-100"}`}>{children}</span>;
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-red-700">
      {message}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-stone-300 p-6 text-center text-sm text-stone-500">{children}</p>;
}

type Automation = { kind: string; status: string; at: number; detail: string | null } | null;

/** Bonus: recent automation activity on a loan, e.g. "Reminder sent 2 days ago". */
export function AutomationLine({ automation }: { automation: Automation }) {
  if (!automation) return null;
  const what = automation.kind === "overdue_reminder" ? "Reminder" : "Notification";
  const verb = { sent: "sent", failed: "failed", skipped: "not sent (automation off)" }[automation.status] ?? automation.status;
  return (
    <p className={`text-xs ${automation.status === "failed" ? "text-red-700" : "text-stone-500"}`}>
      {what} {verb} {timeAgo(automation.at)}
      {automation.status === "failed" && automation.detail ? ` (${automation.detail})` : ""}
    </p>
  );
}
