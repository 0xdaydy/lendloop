"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/format";

/** Read-only, unauthenticated: name and category only (the query returns nothing else). */
export function PublicToolList() {
  const tools = useQuery(api.tools.listPublic);
  if (tools === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (tools.length === 0) return <p className="text-sm text-stone-500">No tools listed yet. Be the first to lend one.</p>;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
      {tools.map((tool) => (
        <li key={tool._id} className="card">
          <p className="font-medium">{tool.name}</p>
          <p className="text-sm text-stone-500">{CATEGORY_LABELS[tool.category]}</p>
        </li>
      ))}
    </ul>
  );
}
