"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import { AdminPanel } from "./AdminPanel";
import { BrowseTools } from "./BrowseTools";
import { IncomingRequests } from "./IncomingRequests";
import { MyListings } from "./MyListings";
import { MyRequests } from "./MyRequests";

const TABS = [
  { id: "browse", label: "All tools" },
  { id: "listings", label: "My listings" },
  { id: "requests", label: "My requests" },
  { id: "incoming", label: "Incoming requests" },
] as const;
type TabId = (typeof TABS)[number]["id"] | "admin";

export function Dashboard() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const ensureUser = useMutation(api.users.ensureUser);
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<TabId>("browse");
  const me = useQuery(api.users.me, ready ? {} : "skip");

  // Provision the Convex user record from the verified Clerk identity on first visit.
  useEffect(() => {
    if (!isAuthenticated) return;
    ensureUser({}).then(() => setReady(true));
  }, [isAuthenticated, ensureUser]);

  if (isLoading || !ready || me === undefined) return <p className="text-sm text-stone-500">Loading your dashboard…</p>;
  if (!me) return <p className="text-sm text-stone-500">Please sign in.</p>;

  const tabs = me.role === "admin" ? [...TABS, { id: "admin" as const, label: "Admin" }] : TABS;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">Hi {me.name.split(" ")[0]}</h1>
        {me.trustedLender && <span className="rounded-full bg-brand-light px-2.5 py-0.5 text-xs font-medium text-brand">Trusted Lender</span>}
      </div>
      <nav className="flex flex-wrap gap-1 border-b border-stone-200" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t.id ? "border-brand text-brand" : "border-transparent text-stone-500 hover:text-stone-800"
            }`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {tab === "browse" && <BrowseTools />}
      {tab === "listings" && <MyListings />}
      {tab === "requests" && <MyRequests />}
      {tab === "incoming" && <IncomingRequests />}
      {tab === "admin" && me.role === "admin" && <AdminPanel />}
    </div>
  );
}
