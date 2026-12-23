"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import type { Doc } from "@/convex/_generated/dataModel";
import { CATEGORY_LABELS, CONDITION_LABELS, errorMessage, type Category, type Condition } from "@/lib/format";
import { Badge, Empty, ErrorText } from "./ui";

type Draft = { name: string; category: Category; condition: Condition; description: string };
const EMPTY: Draft = { name: "", category: "power_tools", condition: "good", description: "" };

export function MyListings() {
  const tools = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Doc<"tools"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    }
  };

  return (
    <div className="space-y-6">
      <ToolForm
        key={editing?._id ?? "new"}
        initial={editing ? { name: editing.name, category: editing.category, condition: editing.condition, description: editing.description } : EMPTY}
        submitLabel={editing ? "Save changes" : "List a tool"}
        onCancel={editing ? () => setEditing(null) : undefined}
        onSubmit={(draft) =>
          run(async () => {
            if (editing) await update({ toolId: editing._id, ...draft });
            else await create(draft);
            setEditing(null);
          })
        }
      />
      <ErrorText message={error} />
      {tools === undefined ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>You have not listed any tools yet.</Empty>
      ) : (
        <ul className="space-y-2">
          {tools.map((tool) => (
            <li key={tool._id} className="card flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">{tool.name}</p>
                <p className="text-xs text-stone-500">
                  {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={tool.availability.state}>{tool.availability.state.replace("_", " ")}</Badge>
                <button className="btn-ghost" onClick={() => setEditing(tool)}>
                  Edit
                </button>
                <button
                  className="btn-danger"
                  onClick={() => window.confirm(`Delete "${tool.name}"?`) && run(() => remove({ toolId: tool._id }))}
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  submitLabel: string;
  onSubmit: (draft: Draft) => Promise<boolean>;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <form
      className="card grid gap-3 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const ok = await onSubmit(draft);
        setBusy(false);
        if (ok && !onCancel) setDraft(EMPTY);
      }}
    >
      <label className="text-sm">
        Name
        <input className="input" value={draft.name} maxLength={80} required onChange={(e) => set("name", e.target.value)} />
      </label>
      <label className="text-sm">
        Category
        <select className="input" value={draft.category} onChange={(e) => set("category", e.target.value as Category)}>
          {Object.entries(CATEGORY_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        Condition
        <select className="input" value={draft.condition} onChange={(e) => set("condition", e.target.value as Condition)}>
          {Object.entries(CONDITION_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        Short description
        <input className="input" value={draft.description} maxLength={500} onChange={(e) => set("description", e.target.value)} />
      </label>
      <div className="flex gap-2 md:col-span-2">
        <button className="btn-primary" disabled={busy}>
          {submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
