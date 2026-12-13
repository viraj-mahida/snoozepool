import { v } from "convex/values";

/**
 * The one wake-up activity picked when the alarm was saved. Missing on rows
 * from older builds; those use math. Must list the same ids as
 * WAKE_ACTIVITIES in rules.ts (tested).
 */
export const activityValidator = v.union(
  v.literal("math"),
  v.literal("walk"),
  v.literal("scan"),
  v.literal("photo"),
  v.literal("type"),
  v.literal("memory"),
  v.literal("light"),
);
