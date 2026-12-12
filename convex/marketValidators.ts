import { v } from "convex/values";

export const coinQuoteValidator = v.object({
  usd: v.number(),
  inr: v.number(),
  // Allowlisted local currencies (see currencies.ts). Optional for rows
  // cached before this field existed.
  prices: v.optional(v.record(v.string(), v.number())),
  change24h: v.union(v.number(), v.null()),
  change7d: v.union(v.number(), v.null()),
});

export const marketSnapshotValidator = v.object({
  fetchedAt: v.number(),
  seeker: coinQuoteValidator,
  solana: coinQuoteValidator,
  bitcoin: coinQuoteValidator,
});
