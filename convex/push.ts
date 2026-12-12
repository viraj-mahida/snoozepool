import { ConvexError, v } from "convex/values";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { api, internal } from "./_generated/api";
import { ownerFromSession } from "./session";
import { deviceRef, isLegacyDeviceId } from "./device";
import { WAKE_WINDOW_SECONDS } from "./rules";
import type { Id } from "./_generated/dataModel";
import { isUsable, morningPushBody, type MarketSnapshot } from "./marketBrief";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const REMINDER_LEAD_MIN = 8 * 60 * 60;
const REMINDER_LEAD_MAX = 14 * 60 * 60;
const BACKUP_AFTER_SECONDS = 2 * 60;

const payloadValidator = v.object({
  to: v.array(v.string()),
  title: v.string(),
  body: v.string(),
  url: v.string(),
  channelId: v.string(),
});

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function pad2(value: number) {
  return value.toString().padStart(2, "0");
}

function clockLabel(hour: number, minute: number) {
  return `${pad2(hour)}:${pad2(minute)}`;
}

async function tokensForDevice(ctx: QueryCtx | MutationCtx, deviceId: string) {
  const rows = await ctx.db
    .query("pushTokens")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
    .take(8);
  return rows.map((row) => row.token);
}

async function tokensForOwner(ctx: QueryCtx | MutationCtx, owner: string) {
  const rows = await ctx.db
    .query("pushTokens")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .take(8);
  return rows.map((row) => row.token);
}

async function sendExpo(
  messages: {
    to: string[];
    title: string;
    body: string;
    url: string;
    channelId: string;
  }[],
) {
  const tickets = messages.flatMap((message) =>
    message.to.map((to) => ({
      to,
      title: message.title,
      body: message.body,
      sound: "default" as const,
      priority: "high" as const,
      channelId: message.channelId,
      data: { url: message.url },
    })),
  );
  if (tickets.length === 0) return;
  const extra = process.env.EXPO_ACCESS_TOKEN;
  const response = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Accept-encoding": "gzip, deflate",
      "Content-Type": "application/json",
      ...(extra ? { Authorization: `Bearer ${extra}` } : {}),
    },
    body: JSON.stringify(tickets),
  });
  if (!response.ok) throw new Error(`Push service returned ${response.status}`);
}

export const register = mutation({
  args: {
    deviceId: v.string(),
    token: v.string(),
    session: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { deviceId: deviceKey, token, session }) => {
    const deviceId = await deviceRef(ctx, deviceKey);
    if (token.length > 200) throw new ConvexError("That is not an Expo push token");
    if (
      !token.startsWith("ExponentPushToken[") &&
      !token.startsWith("ExpoPushToken[")
    ) {
      throw new ConvexError("That is not an Expo push token");
    }
    let owner: string | undefined;
    if (session) {
      try {
        owner = await ownerFromSession(ctx, session);
      } catch {
        owner = undefined;
      }
    }
    const existing = await ctx.db
      .query("pushTokens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (existing) {
      // A token stays with the install that registered it. Anyone can call
      // this mutation, so moving a token to another deviceId here would let
      // them take over someone else's alarm pushes. The one exception is a
      // signed-in caller for the wallet that already owns the token (for
      // example the same phone after a reinstall). A token still tied to an
      // old guessable id can move too: that id can't be used anymore.
      if (existing.deviceId !== deviceId) {
        if (
          (owner && existing.owner === owner) ||
          isLegacyDeviceId(existing.deviceId)
        )
          await ctx.db.patch(existing._id, { deviceId });
        return null;
      }
      if (existing.owner !== owner) await ctx.db.patch(existing._id, { owner });
      return null;
    }
    await ctx.db.insert("pushTokens", { token, deviceId, owner });
    return null;
  },
});

export const send = internalAction({
  args: payloadValidator,
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendExpo([args]);
    return null;
  },
});

export const sendToOwner = internalAction({
  args: {
    owner: v.string(),
    title: v.string(),
    body: v.string(),
    url: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { owner, title, body, url }) => {
    const tokens: string[] = await ctx.runQuery(internal.push.ownerTokens, {
      owner,
    });
    await sendExpo([
      { to: tokens, title, body, url, channelId: "wakepool-alarm" },
    ]);
    return null;
  },
});

export const ownerTokens = internalQuery({
  args: { owner: v.string() },
  returns: v.array(v.string()),
  handler: async (ctx, { owner }) => tokensForOwner(ctx, owner),
});

const jobValidator = v.object({
  to: v.array(v.string()),
  title: v.string(),
  body: v.string(),
  url: v.string(),
  channelId: v.string(),
  /** Wake and miss pushes get a CoinGecko line when a fresh quote exists. */
  market: v.union(v.literal("wake"), v.null()),
  mark: v.union(
    v.object({
      kind: v.literal("live"),
      alarmId: v.id("liveAlarms"),
      field: v.union(
        v.literal("reminderForTs"),
        v.literal("backupForTs"),
        v.literal("missedForTs"),
      ),
      ts: v.number(),
    }),
    v.object({
      kind: v.literal("mock"),
      alarmId: v.id("mockAlarms"),
      field: v.union(
        v.literal("reminderForTs"),
        v.literal("backupForTs"),
        v.literal("missedForTs"),
      ),
      ts: v.number(),
    }),
    v.null(),
  ),
});

export const dueJobs = internalQuery({
  args: { now: v.number() },
  returns: v.array(jobValidator),
  handler: async (ctx, { now }) => {
    const jobs: Array<{
      to: string[];
      title: string;
      body: string;
      url: string;
      channelId: string;
      market: "wake" | null;
      mark:
        | {
            kind: "live";
            alarmId: Id<"liveAlarms">;
            field: "reminderForTs" | "backupForTs" | "missedForTs";
            ts: number;
          }
        | {
            kind: "mock";
            alarmId: Id<"mockAlarms">;
            field: "reminderForTs" | "backupForTs" | "missedForTs";
            ts: number;
          }
        | null;
    }> = [];

    const liveSoon = await ctx.db
      .query("liveAlarms")
      .withIndex("by_nextTs", (q) =>
        q
          .gte("nextTs", now + REMINDER_LEAD_MIN)
          .lte("nextTs", now + REMINDER_LEAD_MAX),
      )
      .take(32);
    for (const alarm of liveSoon) {
      if (
        !alarm.enabled ||
        alarm.committedTs !== alarm.nextTs ||
        alarm.reminderForTs === alarm.nextTs
      )
        continue;
      const to = alarm.deviceId
        ? await tokensForDevice(ctx, alarm.deviceId)
        : await tokensForOwner(ctx, alarm.owner);
      if (to.length === 0) continue;
      jobs.push({
        to,
        title: "SnoozePool",
        body: `Alarm set for ${clockLabel(alarm.hour, alarm.minute)}, 10 SKR at stake`,
        url: "/",
        channelId: "wakepool",
        market: null,
        mark: {
          kind: "live",
          alarmId: alarm._id,
          field: "reminderForTs",
          ts: alarm.nextTs,
        },
      });
    }

    const liveOpen = await ctx.db
      .query("liveAlarms")
      .withIndex("by_nextTs", (q) =>
        q
          .gte("nextTs", now - WAKE_WINDOW_SECONDS)
          .lte("nextTs", now - BACKUP_AFTER_SECONDS),
      )
      .take(32);
    for (const alarm of liveOpen) {
      if (!alarm.enabled || alarm.committedTs !== alarm.nextTs) continue;
      const windowOpen = now <= alarm.nextTs + WAKE_WINDOW_SECONDS;
      if (windowOpen && alarm.backupForTs !== alarm.nextTs) {
        const to = alarm.deviceId
          ? await tokensForDevice(ctx, alarm.deviceId)
          : await tokensForOwner(ctx, alarm.owner);
        if (to.length === 0) continue;
        jobs.push({
          to,
          title: "SnoozePool",
          body: "Time to wake up",
          url: "/ring?pool=real",
          channelId: "wakepool-alarm",
          market: "wake",
          mark: {
            kind: "live",
            alarmId: alarm._id,
            field: "backupForTs",
            ts: alarm.nextTs,
          },
        });
      }
    }

    const mockSoon = await ctx.db
      .query("mockAlarms")
      .withIndex("by_nextTs", (q) =>
        q
          .gte("nextTs", now + REMINDER_LEAD_MIN)
          .lte("nextTs", now + REMINDER_LEAD_MAX),
      )
      .take(32);
    for (const alarm of mockSoon) {
      if (!alarm.enabled || alarm.reminderForTs === alarm.nextTs) continue;
      const to = await tokensForDevice(ctx, alarm.deviceId);
      if (to.length === 0) continue;
      jobs.push({
        to,
        title: "SnoozePool",
        body: `Alarm set for ${clockLabel(alarm.hour, alarm.minute)}`,
        url: "/",
        channelId: "wakepool",
        market: null,
        mark: {
          kind: "mock",
          alarmId: alarm._id,
          field: "reminderForTs",
          ts: alarm.nextTs,
        },
      });
    }

    const mockOpen = await ctx.db
      .query("mockAlarms")
      .withIndex("by_nextTs", (q) =>
        q
          .gte("nextTs", now - WAKE_WINDOW_SECONDS)
          .lte("nextTs", now - BACKUP_AFTER_SECONDS),
      )
      .take(32);
    for (const alarm of mockOpen) {
      if (!alarm.enabled || alarm.backupForTs === alarm.nextTs) continue;
      const to = await tokensForDevice(ctx, alarm.deviceId);
      if (to.length === 0) continue;
      jobs.push({
        to,
        title: "SnoozePool",
        body: "Time to wake up",
        url: "/ring?pool=mock",
        channelId: "wakepool-alarm",
        market: null,
        mark: {
          kind: "mock",
          alarmId: alarm._id,
          field: "backupForTs",
          ts: alarm.nextTs,
        },
      });
    }

    return jobs.slice(0, 32);
  },
});

export const dispatch = internalAction({
  args: {},
  returns: v.object({ sent: v.number() }),
  handler: async (ctx) => {
    const jobs: Array<{
      to: string[];
      title: string;
      body: string;
      url: string;
      channelId: string;
      market: "wake" | null;
      mark:
        | {
            kind: "live";
            alarmId: Id<"liveAlarms">;
            field: "reminderForTs" | "backupForTs" | "missedForTs";
            ts: number;
          }
        | {
            kind: "mock";
            alarmId: Id<"mockAlarms">;
            field: "reminderForTs" | "backupForTs" | "missedForTs";
            ts: number;
          }
        | null;
    }> = await ctx.runQuery(internal.push.dueJobs, { now: nowSeconds() });
    let snapshot: MarketSnapshot | null = null;
    if (jobs.some((job) => job.market !== null)) {
      try {
        snapshot = await ctx.runAction(api.prices.refresh, {});
      } catch {
        snapshot = null;
      }
    }
    const priced =
      snapshot && isUsable(snapshot.fetchedAt, Date.now()) ? snapshot : null;
    let sent = 0;
    for (const job of jobs) {
      const body =
        priced && job.market === "wake" ? morningPushBody(priced) : job.body;
      try {
        await sendExpo([{ ...job, body }]);
      } catch {
        continue; // Leave unmarked for the next dispatch.
      }
      if (job.mark?.kind === "live") {
        await ctx.runMutation(internal.live.markPush, {
          alarmId: job.mark.alarmId,
          field: job.mark.field,
          ts: job.mark.ts,
        });
      }
      if (job.mark?.kind === "mock") {
        await ctx.runMutation(internal.pool.markPush, {
          alarmId: job.mark.alarmId,
          field: job.mark.field,
          ts: job.mark.ts,
        });
      }
      sent += 1;
    }
    return { sent };
  },
});

export const dropInvalid = internalMutation({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, { token }) => {
    const row = await ctx.db
      .query("pushTokens")
      .withIndex("by_token", (q) => q.eq("token", token))
      .unique();
    if (row) await ctx.db.delete(row._id);
    return null;
  },
});
