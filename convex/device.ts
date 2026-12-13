import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { hashToken } from "./session";

/**
 * The practice-alarm API has no wallet sign-in, so each install has a device
 * key: "device-" plus 24 random bytes in hex, made on the phone and never
 * shown anywhere. It works like a password. The server never stores the key
 * itself, only its hash (the stored deviceId, "dh_" plus 64 hex digits), so
 * a database export, a log or a stored row can't be used to act as a phone,
 * and a wallet user can only tie a challenge to a phone whose key they hold.
 */
export const DEVICE_ID_PATTERN = /^device-[0-9a-f]{48}$/;

/** What the server stores in deviceId fields. */
export const STORED_DEVICE_PATTERN = /^dh_[0-9a-f]{64}$/;

/** Builds before Nov 2026 used `device-<ms>-<random 0..1e9>`, which is guessable. */
const LEGACY_DEVICE_ID_PATTERN = /^device-\d{10,16}-\d{1,10}$/;

/**
 * Old guessable ids can move their practice alarms to a new key until this
 * time: unix seconds for 2 Feb 2027 00:00 UTC, so all of 1 Feb 2027 (UTC)
 * still counts. After it, adoptDevice does nothing.
 */
export const LEGACY_ADOPT_UNTIL = 1801526400;

export function isDeviceId(deviceKey: string) {
  return DEVICE_ID_PATTERN.test(deviceKey);
}

export function isLegacyDeviceId(deviceKey: string) {
  return LEGACY_DEVICE_ID_PATTERN.test(deviceKey);
}

export function assertDeviceId(deviceKey: string) {
  if (!isDeviceId(deviceKey)) {
    throw new ConvexError("Update the app to keep using alarms on this phone.");
  }
  return deviceKey;
}

/** The stored deviceId for a device key. */
export async function storedDeviceId(deviceKey: string) {
  return `dh_${await hashToken(`device:${deviceKey}`)}`;
}

/**
 * Check a device key from the phone and return its stored deviceId. Rows
 * saved by earlier builds hold the key itself; they are moved to the hash
 * here, the first time the phone that holds the key calls in.
 */
export async function deviceRef(ctx: MutationCtx, deviceKey: string) {
  assertDeviceId(deviceKey);
  const deviceId = await storedDeviceId(deviceKey);
  await moveRows(ctx, deviceKey, deviceId);
  return deviceId;
}

async function moveRows(ctx: MutationCtx, from: string, to: string) {
  const alarms = await ctx.db
    .query("mockAlarms")
    .withIndex("by_device", (q) => q.eq("deviceId", from))
    .take(64);
  for (const row of alarms) await ctx.db.patch(row._id, { deviceId: to });
  const tokens = await ctx.db
    .query("pushTokens")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", from))
    .take(8);
  for (const row of tokens) await ctx.db.patch(row._id, { deviceId: to });
  const live = await ctx.db
    .query("liveAlarms")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", from))
    .take(64);
  for (const row of live) await ctx.db.patch(row._id, { deviceId: to });
}

/**
 * One-time move of practice alarms from an old guessable id to a new device
 * key. The old id is the only secret the old install ever had, so it is the
 * proof, and that proof is weak. So this only moves practice alarms (no
 * money), only into a key that has none yet, and only until
 * LEGACY_ADOPT_UNTIL. Push tokens and challenges are not moved by it: the
 * new key registers its push token again, and a challenge tied to an old id
 * is claimed by its wallet's signed-in session (live.acknowledge).
 */
export const adoptDevice = mutation({
  args: { from: v.string(), to: v.string() },
  returns: v.null(),
  handler: async (ctx, { from, to }) => {
    const target = await deviceRef(ctx, to);
    if (
      !isLegacyDeviceId(from) ||
      Math.floor(Date.now() / 1000) > LEGACY_ADOPT_UNTIL
    ) {
      throw new ConvexError("Nothing to move from that id.");
    }
    const already = await ctx.db
      .query("mockAlarms")
      .withIndex("by_device", (q) => q.eq("deviceId", target))
      .first();
    if (already) return null;
    const alarms = await ctx.db
      .query("mockAlarms")
      .withIndex("by_device", (q) => q.eq("deviceId", from))
      .take(64);
    for (const row of alarms) await ctx.db.patch(row._id, { deviceId: target });
    return null;
  },
});

/**
 * Background clean-up for rows of phones that haven't called in since the
 * hashing change: raw device keys are replaced by their hash. Rows tied to
 * an old guessable id: push tokens are dropped (the phone registers again),
 * and challenges are untied from the phone (their wallet claims them again).
 * Practice alarms on old ids stay until the phone moves them (adoptDevice).
 */
export const hashStoredIds = internalMutation({
  args: {
    /** Where the last run stopped in the practice alarms. */
    cursor: v.optional(v.string()),
  },
  returns: v.number(),
  handler: async (ctx, { cursor }) => {
    let changed = 0;
    const raw = (id: string | undefined) =>
      !!id && id.startsWith("device-") && !STORED_DEVICE_PATTERN.test(id);
    // Practice alarms on old ids stay in this range, so walk it page by page
    // instead of rereading the same first rows every run.
    const page = await ctx.db
      .query("mockAlarms")
      .withIndex("by_device", (q) =>
        q.gte("deviceId", "device-").lt("deviceId", "device."),
      )
      .paginate({ cursor: cursor ?? null, numItems: 256 });
    for (const row of page.page) {
      if (!raw(row.deviceId) || isLegacyDeviceId(row.deviceId)) continue;
      await ctx.db.patch(row._id, {
        deviceId: await storedDeviceId(row.deviceId),
      });
      changed += 1;
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.device.hashStoredIds, {
        cursor: page.continueCursor,
      });
    const tokens = await ctx.db
      .query("pushTokens")
      .withIndex("by_deviceId", (q) =>
        q.gte("deviceId", "device-").lt("deviceId", "device."),
      )
      .take(128);
    for (const row of tokens) {
      if (!raw(row.deviceId)) continue;
      if (isLegacyDeviceId(row.deviceId)) await ctx.db.delete(row._id);
      else
        await ctx.db.patch(row._id, {
          deviceId: await storedDeviceId(row.deviceId),
        });
      changed += 1;
    }
    const live = await ctx.db
      .query("liveAlarms")
      .withIndex("by_deviceId", (q) =>
        q.gte("deviceId", "device-").lt("deviceId", "device."),
      )
      .take(128);
    for (const row of live) {
      if (!raw(row.deviceId)) continue;
      await ctx.db.patch(
        row._id,
        isLegacyDeviceId(row.deviceId!)
          ? { deviceId: undefined, armed: undefined }
          : { deviceId: await storedDeviceId(row.deviceId!) },
      );
      changed += 1;
    }
    return changed;
  },
});
