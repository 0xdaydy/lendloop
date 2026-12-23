"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/format";
import { LoanList } from "./LoanList";
import { ErrorText } from "./ui";

export function IncomingRequests() {
  const loans = useQuery(api.loans.incoming);
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);
  const guard = (p: Promise<unknown>) => p.then(() => setError(null)).catch((e) => setError(errorMessage(e)));

  return (
    <div className="space-y-3">
      <ErrorText message={error} />
      <LoanList
        loans={loans}
        perspective="lender"
        empty="Nobody has asked to borrow your tools yet."
        actions={(loan) => (
          <>
            {loan.status === "pending" && (
              <>
                <button className="btn-primary" onClick={() => guard(decide({ loanId: loan._id, decision: "approve" }))}>
                  Approve
                </button>
                <button className="btn-ghost" onClick={() => guard(decide({ loanId: loan._id, decision: "decline" }))}>
                  Decline
                </button>
              </>
            )}
            {loan.status === "approved" && (
              <button className="btn-ghost" onClick={() => guard(markReturned({ loanId: loan._id }))}>
                Mark returned
              </button>
            )}
          </>
        )}
      />
    </div>
  );
}
