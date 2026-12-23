"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { CATEGORY_LABELS, CONDITION_LABELS, errorMessage, todayISO, type Category } from "@/lib/format";
import { Badge, Empty, ErrorText } from "./ui";

export function BrowseTools() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm">
        <span className="text-stone-600">Category</span>
        <select className="input w-auto" value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {tools === undefined ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>No tools in this category yet.</Empty>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool._id} className="card space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{tool.name}</p>
                  <p className="text-xs text-stone-500">
                    {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} · lent by {tool.isMine ? "you" : tool.ownerName}
                    {tool.ownerTrusted && " (Trusted Lender)"}
                  </p>
                </div>
                {tool.availability.state === "available" ? (
                  <Badge tone="available">Available</Badge>
                ) : tool.availability.state === "on_loan" ? (
                  <Badge tone="on_loan">On loan until {tool.availability.until}</Badge>
                ) : (
                  <Badge tone="overdue">Overdue</Badge>
                )}
              </div>
              {tool.description && <p className="text-sm text-stone-700">{tool.description}</p>}
              {!tool.isMine && <RequestForm toolId={tool._id} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RequestForm({ toolId }: { toolId: Id<"tools"> }) {
  const request = useMutation(api.loans.request);
  const [open, setOpen] = useState(false);
  const [startDate, setStart] = useState(todayISO());
  const [endDate, setEnd] = useState(todayISO());
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (sent) return <p className="text-sm text-emerald-700">Request sent. You can follow it under My requests.</p>;
  if (!open)
    return (
      <button className="btn-ghost" onClick={() => setOpen(true)}>
        Request to borrow
      </button>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await request({ toolId, startDate, endDate });
          setSent(true);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="text-xs text-stone-600">
        From
        <input type="date" className="input" min={todayISO()} value={startDate} onChange={(e) => setStart(e.target.value)} required />
      </label>
      <label className="text-xs text-stone-600">
        To
        <input type="date" className="input" min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} required />
      </label>
      <button className="btn-primary" disabled={busy}>
        Send request
      </button>
      <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
        Cancel
      </button>
      <div className="w-full">
        <ErrorText message={error} />
      </div>
    </form>
  );
}
