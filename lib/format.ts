import { ConvexError } from "convex/values";

export const CATEGORY_LABELS = {
  power_tools: "Power tools",
  hand_tools: "Hand tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  cleaning: "Cleaning",
  other: "Other",
} as const;
export type Category = keyof typeof CATEGORY_LABELS;

export const CONDITION_LABELS = { new: "New", good: "Good", fair: "Fair", worn: "Worn" } as const;
export type Condition = keyof typeof CONDITION_LABELS;

/** Shows the server's validation message; never leaks stack traces or internals. */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: string } | string;
    return typeof data === "string" ? data : (data.message ?? "Something went wrong.");
  }
  return "Something went wrong. Please try again.";
}

export function timeAgo(ms: number, now = Date.now()): string {
  const minutes = Math.round((now - ms) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}
