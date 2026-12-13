import { ConvexError, v } from "convex/values";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import {
  activityOf,
  canCheckIn,
  clampSnoozeMinutes,
  nextAlarmTsForZone,
  snoozeUntil,
  upcomingAlarmTimes,
  validAlarmTime,
  WAKE_WINDOW_SECONDS,
} from "./rules";
import { deviceRef, isDeviceId, storedDeviceId } from "./device";
import { activityValidator } from "./activityValidator";

const alarmValidator = v.object({
  _id: v.id("mockAlarms"),
  hour: v.number(),
  minute: v.number(),
  days: v.number(),
  label: v.string(),
  enabled: v.boolean(),
  nextTs: v.number(),
  snooze: v.boolean(),
  snoozeMinutes: v.number(),
  activity: activityValidator,
});

const scheduleValidator = v.object({
  times: v.array(v.number()),
  snooze: v.boolean(),
});

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function snoozeOn(alarm: { snooze?: boolean }) {
  return alarm.snooze !== false;
}

function snoozeMinutesOf(alarm: { snoozeMinutes?: number }) {
  return clampSnoozeMinutes(alarm.snoozeMinutes);
}

async function listAlarms(ctx: { db: MutationCtx["db"] }, deviceId: string) {
  return await ctx.db
    .query("mockAlarms")
    .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
    .take(64);
}

async function findTime(
  ctx: MutationCtx,
  deviceId: string,
  hour: number,
  minute: number,
  except?: string,
) {
  const rows = await ctx.db
    .query("mockAlarms")
    .withIndex("by_device_and_time", (q) =>
      q.eq("deviceId", deviceId).eq("hour", hour).eq("minute", minute),
    )
    .take(8);
  return rows.find((row) => row._id !== except) ?? null;
}

const zoneValidator = {
  timeZone: v.optional(v.string()),
  tzOffset: v.optional(v.number()),
};

/** Only keep a sane zone: an IANA-looking name and a real offset. */
function zoneArgs(args: { timeZone?: string; tzOffset?: number }): {
  timeZone?: string;
  tzOffset?: number;
} {
  const zone: { timeZone?: string; tzOffset?: number } = {};
  if (args.timeZone && args.timeZone.length <= 64)
    zone.timeZone = args.timeZone;
  if (
    args.tzOffset != null &&
    Number.isFinite(args.tzOffset) &&
    Math.abs(args.tzOffset) <= 14 * 60
  ) {
    zone.tzOffset = Math.round(args.tzOffset);
  }
  return zone;
}

function nextFor(
  now: number,
  alarm: {
    hour: number;
    minute: number;
    days: number;
    timeZone?: string;
    tzOffset?: number;
  },
) {
  return nextAlarmTsForZone(now, alarm.hour, alarm.minute, alarm.days, alarm);
}

/**
 * Free alarms follow the phone's current zone, like the system clock app:
 * travel or a DST change keeps 07:00 at 07:00 local. A snoozed or already
 * ringing alarm keeps its time.
 */
async function followZone(
  ctx: MutationCtx,
  deviceId: string,
  zone: { timeZone?: string; tzOffset?: number },
) {
  if (zone.timeZone == null && zone.tzOffset == null) return;
  const now = nowSeconds();
  const alarms = await listAlarms(ctx, deviceId);
  for (const alarm of alarms) {
    if (alarm.timeZone === zone.timeZone && alarm.tzOffset === zone.tzOffset)
      continue;
    const scheduled = alarm.enabled && alarm.nextTs > now + WAKE_WINDOW_SECONDS;
    const regular = scheduled && alarm.nextTs === nextFor(now, alarm);
    await ctx.db.patch(alarm._id, {
      ...zone,
      ...(regular ? { nextTs: nextFor(now, { ...alarm, ...zone }) } : {}),
    });
  }
}

async function rollPastAlarms(ctx: MutationCtx, deviceId: string) {
  const now = nowSeconds();
  const alarms = await listAlarms(ctx, deviceId);
  for (const alarm of alarms) {
    if (!alarm.enabled || alarm.nextTs <= 0) continue;
    if (now <= alarm.nextTs + WAKE_WINDOW_SECONDS) continue;
    const next = alarm.days === 0 ? 0 : nextFor(now, alarm);
    await ctx.db.patch(alarm._id, {
      nextTs: next,
      enabled: alarm.days === 0 ? false : alarm.enabled,
    });
  }
}

async function advanceAfter(
  ctx: MutationCtx,
  deviceId: string,
  alarmTs: number,
) {
  const now = nowSeconds();
  const alarms = await listAlarms(ctx, deviceId);
  for (const alarm of alarms) {
    if (alarm.nextTs !== alarmTs) continue;
    const next = alarm.days === 0 ? 0 : nextFor(now, alarm);
    await ctx.db.patch(alarm._id, {
      nextTs: next,
      enabled: alarm.days === 0 ? false : alarm.enabled,
    });
  }
}

async function scheduleFor(ctx: MutationCtx, deviceId: string) {
  const now = nowSeconds();
  const alarms = await listAlarms(ctx, deviceId);
  return {
    times: [
      ...new Set(
        alarms
          .filter((alarm) => alarm.enabled && alarm.nextTs > now)
          .flatMap((alarm) => upcomingAlarmTimes(alarm.nextTs, alarm)),
      ),
    ].sort((a, b) => a - b),
    snooze: alarms.some((alarm) => alarm.enabled && snoozeOn(alarm)),
  };
}

async function ringingAlarm(ctx: MutationCtx, deviceId: string) {
  const now = nowSeconds();
  const alarms = await listAlarms(ctx, deviceId);
  return (
    alarms
      .filter((alarm) => alarm.enabled && canCheckIn(now, alarm.nextTs))
      .slice()
      .sort((a, b) => a.nextTs - b.nextTs)[0] ?? null
  );
}

export const mine = query({
  args: { deviceId: v.string() },
  returns: v.object({
    alarms: v.array(alarmValidator),
  }),
  handler: async (ctx, { deviceId: deviceKey }) => {
    if (!isDeviceId(deviceKey)) return { alarms: [] };
    // Rows from earlier builds still hold the key until the phone's next
    // write moves them to the hash (deviceRef), so read both.
    const alarms = [];
    for (const deviceId of [await storedDeviceId(deviceKey), deviceKey]) {
      alarms.push(
        ...(await ctx.db
          .query("mockAlarms")
          .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
          .take(64)),
      );
    }
    return {
      alarms: alarms.map((alarm) => ({
        _id: alarm._id,
        hour: alarm.hour,
        minute: alarm.minute,
        days: alarm.days,
        label: alarm.label,
        enabled: alarm.enabled,
        nextTs: alarm.nextTs,
        snooze: snoozeOn(alarm),
        snoozeMinutes: snoozeMinutesOf(alarm),
        activity: activityOf(alarm.activity),
      })),
    };
  },
});

export const saveAlarm = mutation({
  args: {
    deviceId: v.string(),
    alarmId: v.union(v.id("mockAlarms"), v.null()),
    hour: v.number(),
    minute: v.number(),
    days: v.number(),
    label: v.string(),
    snooze: v.boolean(),
    snoozeMinutes: v.number(),
    activity: v.optional(activityValidator),
    ...zoneValidator,
  },
  returns: v.id("mockAlarms"),
  handler: async (ctx, args) => {
    const deviceId = await deviceRef(ctx, args.deviceId);
    const now = nowSeconds();
    if (!validAlarmTime(args.hour, args.minute, args.days) || !Number.isFinite(args.snoozeMinutes)) {
      throw new ConvexError("Alarm time is invalid");
    }
    if (!args.alarmId && (await listAlarms(ctx, deviceId)).length >= 64)
      throw new ConvexError("Delete an alarm before adding another.");
    const clash = await findTime(
      ctx,
      deviceId,
      args.hour,
      args.minute,
      args.alarmId ?? undefined,
    );
    if (clash) throw new ConvexError("You already have an alarm at this time");
    const zone = zoneArgs(args);
    const nextTs = nextAlarmTsForZone(
      now,
      args.hour,
      args.minute,
      args.days,
      zone,
    );
    const fields = {
      deviceId,
      hour: args.hour,
      minute: args.minute,
      days: args.days,
      label: args.label.slice(0, 40),
      enabled: true,
      nextTs,
      snooze: args.snooze,
      snoozeMinutes: clampSnoozeMinutes(args.snoozeMinutes),
      // Missing from older apps: keep what the alarm had (math if nothing).
      ...(args.activity !== undefined ? { activity: args.activity } : {}),
      ...zone,
    };
    if (args.alarmId) {
      const existing = await ctx.db.get(args.alarmId);
      if (!existing || existing.deviceId !== deviceId)
        throw new ConvexError("No alarm to cancel");
      await ctx.db.patch(args.alarmId, fields);
      return args.alarmId;
    }
    return await ctx.db.insert("mockAlarms", fields);
  },
});

export const setAlarmEnabled = mutation({
  args: {
    deviceId: v.string(),
    alarmId: v.id("mockAlarms"),
    enabled: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { deviceId: deviceKey, alarmId, enabled }) => {
    const deviceId = await deviceRef(ctx, deviceKey);
    const alarm = await ctx.db.get(alarmId);
    if (!alarm || alarm.deviceId !== deviceId)
      throw new ConvexError("No alarm to cancel");
    const now = nowSeconds();
    await ctx.db.patch(alarmId, {
      enabled,
      nextTs: enabled ? nextFor(now, alarm) : 0,
    });
    return null;
  },
});

export const deleteAlarm = mutation({
  args: { deviceId: v.string(), alarmId: v.id("mockAlarms") },
  returns: v.null(),
  handler: async (ctx, { deviceId: deviceKey, alarmId }) => {
    const deviceId = await deviceRef(ctx, deviceKey);
    const alarm = await ctx.db.get(alarmId);
    if (!alarm || alarm.deviceId !== deviceId)
      throw new ConvexError("No alarm to cancel");
    await ctx.db.delete(alarmId);
    return null;
  },
});

export const syncDevice = mutation({
  args: { deviceId: v.string(), ...zoneValidator },
  returns: scheduleValidator,
  handler: async (ctx, args) => {
    const deviceId = await deviceRef(ctx, args.deviceId);
    await followZone(ctx, deviceId, zoneArgs(args));
    await rollPastAlarms(ctx, deviceId);
    return await scheduleFor(ctx, deviceId);
  },
});

export const beginRing = mutation({
  args: { deviceId: v.string() },
  returns: v.union(
    v.object({
      alarmTs: v.number(),
      label: v.string(),
      snooze: v.boolean(),
      snoozeMinutes: v.number(),
      activity: activityValidator,
    }),
    v.null(),
  ),
  handler: async (ctx, { deviceId: deviceKey }) => {
    const deviceId = await deviceRef(ctx, deviceKey);
    await rollPastAlarms(ctx, deviceId);
    const open = await ringingAlarm(ctx, deviceId);
    if (!open) return null;
    return {
      alarmTs: open.nextTs,
      label: open.label,
      snooze: snoozeOn(open),
      snoozeMinutes: snoozeMinutesOf(open),
      activity: activityOf(open.activity),
    };
  },
});

export const dismissAlarm = mutation({
  args: { deviceId: v.string() },
  returns: scheduleValidator,
  handler: async (ctx, { deviceId: deviceKey }) => {
    const deviceId = await deviceRef(ctx, deviceKey);
    const open = await ringingAlarm(ctx, deviceId);
    if (open) await advanceAfter(ctx, deviceId, open.nextTs);
    return await scheduleFor(ctx, deviceId);
  },
});

export const snoozeAlarm = mutation({
  args: { deviceId: v.string() },
  returns: scheduleValidator,
  handler: async (ctx, { deviceId: deviceKey }) => {
    const deviceId = await deviceRef(ctx, deviceKey);
    const open = await ringingAlarm(ctx, deviceId);
    if (open && snoozeOn(open)) {
      await ctx.db.patch(open._id, {
        nextTs: snoozeUntil(nowSeconds(), snoozeMinutesOf(open)),
      });
    }
    return await scheduleFor(ctx, deviceId);
  },
});

export const markPush = internalMutation({
  args: {
    alarmId: v.id("mockAlarms"),
    field: v.union(
      v.literal("reminderForTs"),
      v.literal("backupForTs"),
      v.literal("missedForTs"),
    ),
    ts: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { alarmId, field, ts }) => {
    const alarm = await ctx.db.get(alarmId);
    if (!alarm) return null;
    await ctx.db.patch(alarmId, { [field]: ts });
    return null;
  },
});

export const advanceDue = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = nowSeconds();
    const due = await ctx.db
      .query("mockAlarms")
      .withIndex("by_nextTs", (q) => q.gte("nextTs", 1).lte("nextTs", now))
      .take(64);
    const devices = [...new Set(due.map((alarm) => alarm.deviceId))];
    for (const deviceId of devices) {
      await rollPastAlarms(ctx, deviceId);
    }
    return null;
  },
});
