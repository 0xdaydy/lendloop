import { ConvexError } from "convex/values";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_LOAN_DAYS = 30;

export function todayUTC(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function isValidDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function daysBetween(start: string, end: string): number {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** Inclusive date ranges overlap when each starts before the other ends. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function assertLoanRange(startDate: string, endDate: string, now = Date.now()) {
  if (!isValidDate(startDate) || !isValidDate(endDate)) {
    throw new ConvexError({ code: "INVALID", message: "Dates must be YYYY-MM-DD." });
  }
  if (startDate < todayUTC(now)) {
    throw new ConvexError({ code: "INVALID", message: "Start date cannot be in the past." });
  }
  if (endDate < startDate) {
    throw new ConvexError({ code: "INVALID", message: "End date must be on or after the start date." });
  }
  if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
    throw new ConvexError({ code: "INVALID", message: `Loans are limited to ${MAX_LOAN_DAYS} days.` });
  }
}
