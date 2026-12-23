"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS, errorMessage } from "@/lib/format";
import { LoanList } from "./LoanList";
import { Empty, ErrorText } from "./ui";

/** Rendered only for admins, but every call here is re-authorized by requireAdmin() in Convex. */
export function AdminPanel() {
  const users = useQuery(api.users.list);
  const tools = useQuery(api.tools.list, {});
  const loans = useQuery(api.loans.all);
  const setTrusted = useMutation(api.users.setTrustedLender);
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState<string | null>(null);
  const guard = (p: Promise<unknown>) => p.then(() => setError(null)).catch((e) => setError(errorMessage(e)));

  return (
    <div className="space-y-8">
      <ErrorText message={error} />
      <section className="space-y-2">
        <h2 className="font-semibold">Neighbors</h2>
        {users === undefined ? null : (
          <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
            {users.map((u) => (
              <li key={u._id} className="flex items-center justify-between px-4 py-2 text-sm">
                <span>
                  {u.name} {u.role === "admin" && <span className="text-xs text-stone-500">(admin)</span>}
                </span>
                <label className="flex items-center gap-2 text-xs text-stone-600">
                  <input type="checkbox" checked={u.trustedLender} onChange={(e) => guard(setTrusted({ userId: u._id, trusted: e.target.checked }))} />
                  Trusted Lender
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">All listings</h2>
        {tools === undefined ? null : tools.length === 0 ? (
          <Empty>No listings.</Empty>
        ) : (
          <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
            {tools.map((t) => (
              <li key={t._id} className="flex items-center justify-between px-4 py-2 text-sm">
                <span>
                  {t.name} <span className="text-xs text-stone-500">· {CATEGORY_LABELS[t.category]} · {t.ownerName}</span>
                </span>
                <button className="btn-danger" onClick={() => window.confirm(`Remove "${t.name}"?`) && guard(remove({ toolId: t._id }))}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">All loans</h2>
        <LoanList loans={loans} perspective="admin" empty="No loans yet." />
      </section>
    </div>
  );
}
