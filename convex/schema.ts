import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { coinQuoteValidator } from "./marketValidators";
import { activityValidator } from "./activityValidator";

export default defineSchema({
  mockBalances: defineTable({
    deviceId: v.string(),
    credits: v.number(),
    lastDelta: v.optional(v.number()),
    lastRoundId: v.optional(v.number()),
  }).index("by_device", ["deviceId"]),
  mockAlarms: defineTable({
    deviceId: v.string(),
    hour: v.number(),
    minute: v.number(),
    days: v.number(),
    label: v.string(),
    enabled: v.boolean(),
    nextTs: v.number(),
    snooze: v.optional(v.boolean()),
    snoozeMinutes: v.optional(v.number()),
    /** The one wake-up activity; missing means math. */
    activity: v.optional(activityValidator),
    /** Phone zone (IANA) and offset at save; missing on rows from older builds. */
    timeZone: v.optional(v.string()),
    tzOffset: v.optional(v.number()),
    reminderForTs: v.optional(v.number()),
    backupForTs: v.optional(v.number()),
    missedForTs: v.optional(v.number()),
  })
    .index("by_device", ["deviceId"])
    .index("by_device_and_time", ["deviceId", "hour", "minute"])
    .index("by_nextTs", ["nextTs"]),
  mockPositions: defineTable({
    key: v.string(),
    deviceId: v.string(),
    roundId: v.number(),
    alarmTs: v.number(),
    status: v.string(),
    payout: v.optional(v.number()),
  })
    .index("by_device", ["deviceId"])
    .index("by_round", ["roundId"])
    .index("by_key", ["key"])
    .index("by_device_and_round", ["deviceId", "roundId"])
    .index("by_device_and_ts", ["deviceId", "alarmTs"]),
  faucetClaims: defineTable({
    wallet: v.string(),
    claimedAt: v.number(),
  }).index("by_wallet", ["wallet"]),
  loginNonces: defineTable({
    nonce: v.string(),
    expiresAt: v.number(),
  })
    .index("by_nonce", ["nonce"])
    .index("by_expiresAt", ["expiresAt"]),
  sessions: defineTable({
    tokenHash: v.string(),
    owner: v.string(),
    /** ms. Missing on rows from older builds; those expire 30 days after creation. */
    expiresAt: v.optional(v.number()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_owner", ["owner"])
    .index("by_expiresAt", ["expiresAt"]),
  liveAlarms: defineTable({
    owner: v.string(),
    hour: v.number(),
    minute: v.number(),
    tzOffset: v.number(),
    /** IANA zone so repeats follow DST; missing on rows from older builds. */
    timeZone: v.optional(v.string()),
    days: v.number(),
    label: v.string(),
    /** The one wake-up activity; missing means math. */
    activity: v.optional(activityValidator),
    enabled: v.boolean(),
    nextTs: v.number(),
    commitError: v.optional(v.string()),
    /** nextTs the crank booked on-chain; equal to nextTs once committed. */
    committedTs: v.optional(v.number()),
    /** Last failed booking attempt, for retry backoff. */
    commitTriedAt: v.optional(v.number()),
    bookingUntil: v.optional(v.number()),
    deviceId: v.optional(v.string()),
    reminderForTs: v.optional(v.number()),
    backupForTs: v.optional(v.number()),
    missedForTs: v.optional(v.number()),
    /** Occurrences (seconds) the phone reported as armed. Only these get booked. */
    armed: v.optional(v.array(v.number())),
    /** Occurrence whose booking or cancel landed with an unknown result. */
    checkTs: v.optional(v.number()),
    checkKind: v.optional(v.union(v.literal("commit"), v.literal("cancel"))),
    /** When to read the chain for checkTs (seconds); 0 or missing means nothing to check. */
    checkAfter: v.optional(v.number()),
    /** lastValidBlockHeight of the unsure transaction; it can't land past this height. */
    checkHeight: v.optional(v.number()),
    /** Revision of the current check; a reconcile for an older one is ignored. */
    checkRev: v.optional(v.number()),
    /** An edit is cancelling the booking on-chain until this time (seconds). */
    editUntil: v.optional(v.number()),
    /** Revision of that edit; its result is only applied if this still matches. */
    editRev: v.optional(v.number()),
    /** Counter for checkRev and editRev. */
    rev: v.optional(v.number()),
  })
    .index("by_owner", ["owner"])
    .index("by_owner_and_time", ["owner", "hour", "minute"])
    .index("by_nextTs", ["nextTs"])
    .index("by_deviceId", ["deviceId"])
    .index("by_checkAfter", ["checkAfter"]),
  pushTokens: defineTable({
    token: v.string(),
    deviceId: v.string(),
    owner: v.optional(v.string()),
  })
    .index("by_token", ["token"])
    .index("by_deviceId", ["deviceId"])
    .index("by_owner", ["owner"]),
  // A short lease coalesces simultaneous cold requests and backs off
  // after upstream failures even when there is no quote yet.
  marketRefresh: defineTable({ key: v.string(), startedAt: v.number() })
    .index("by_key", ["key"]),
  /** One row, key "market". CoinGecko quotes, refreshed at most every 60s. */
  marketCache: defineTable({
    key: v.string(),
    fetchedAt: v.number(),
    seeker: coinQuoteValidator,
    solana: coinQuoteValidator,
    bitcoin: coinQuoteValidator,
  }).index("by_key", ["key"]),
});
