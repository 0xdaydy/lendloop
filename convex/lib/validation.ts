import { ConvexError } from "convex/values";

export function cleanText(value: string, field: string, min: number, max: number): string {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length < min || trimmed.length > max) {
    throw new ConvexError({
      code: "INVALID",
      message: `${field} must be between ${min} and ${max} characters.`,
    });
  }
  return trimmed;
}
