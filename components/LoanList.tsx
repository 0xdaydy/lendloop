"use client";

import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "@/convex/_generated/api";
import { AutomationLine, Badge, Empty } from "./ui";

export type Loan = FunctionReturnType<typeof api.loans.myRequests>[number];

export function LoanList({
  loans,
  empty,
  perspective,
  actions,
}: {
  loans: Loan[] | undefined;
  empty: string;
  perspective: "borrower" | "lender" | "admin";
  actions?: (loan: Loan) => ReactNode;
}) {
  if (loans === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (loans.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="space-y-2">
      {loans.map((loan) => (
        <li key={loan._id} className="card flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="font-medium">{loan.toolName}</p>
            <p className="text-xs text-stone-500">
              {loan.startDate} → {loan.endDate} ·{" "}
              {perspective === "borrower"
                ? `from ${loan.lenderName}${loan.lenderTrusted ? " (Trusted Lender)" : ""}`
                : perspective === "lender"
                  ? `requested by ${loan.borrowerName}`
                  : `${loan.borrowerName} borrows from ${loan.lenderName}`}
            </p>
            <AutomationLine automation={loan.latestAutomation} />
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={loan.overdue ? "overdue" : loan.status}>{loan.overdue ? "overdue" : loan.status}</Badge>
            {actions?.(loan)}
          </div>
        </li>
      ))}
    </ul>
  );
}
