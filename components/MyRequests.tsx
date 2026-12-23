"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { errorMessage } from "@/lib/format";
import { LoanList } from "./LoanList";
import { ErrorText } from "./ui";

export function MyRequests() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <ErrorText message={error} />
      <LoanList
        loans={loans}
        perspective="borrower"
        empty="You have not asked to borrow anything yet."
        actions={(loan) =>
          loan.status === "pending" && (
            <button className="btn-ghost" onClick={() => cancel({ loanId: loan._id }).catch((e) => setError(errorMessage(e)))}>
              Cancel
            </button>
          )
        }
      />
    </div>
  );
}
