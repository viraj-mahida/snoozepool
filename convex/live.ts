import { ConvexError, v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { ownerFromSession } from "./session";
import { deviceRef, isLegacyDeviceId } from "./device";
import {
  activityOf,
  canCancel,
  CHAIN_HOLD_SECONDS,
  validAlarmTime,
  upcomingAlarmTimes,
  challengeLocked,
  LOCKED_CHALLENGE_MESSAGE,
  deviceRoundClash,
  MIN_LEAD_SECONDS,
  MAX_LEAD_SECONDS,
  nextAlarmTsForZone,
  nextChallengeTs,
  armedOccurrences,
  phoneArmed,
  readyToBook,
  bookingUnsettled,
  ownerRoundClash,
  ROUND_CLASH_MESSAGE,
  TOO_SOON_MESSAGE,
  WAKE_WINDOW_SECONDS,
} from "./rules";
import type { Doc, Id } from "./_generated/dataModel";
import { activityValidator } from "./activityValidator";

const alarmValidator = v.object({
  _id: v.id("liveAlarms"),
  timeZone: v.optional(v.string()),
  tzOffset: v.number(),
  hour: v.number(),
  minute: v.number(),
  days: v.number(),
  label: v.string(),
  activity: activityValidator,
  enabled: v.boolean(),
  nextTs: v.number(),
  commitError: v.union(v.string(), v.null()),
  /** alarmTs the crank booked on-chain (null until booked). */
  committedTs: v.union(v.number(), v.null()),
  /** True when the phone reported this occurrence as armed, so it can be booked. */
  armed: v.boolean(),
});

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function timesForOwner(ctx: QueryCtx | MutationCtx, owner: string) {
  const alarms = await ctx.db
    .query("liveAlarms")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .take(64);
  return alarms
    .filter((alarm) => alarm.enabled && alarm.nextTs > 0)
    .flatMap((alarm) => upcomingAlarmTimes(alarm.nextTs, alarm));
}

async function findTime(
  ctx: MutationCtx,
  owner: string,
  hour: number,
  minute: number,
  except?: Id<"liveAlarms">,
) {
  const rows = await ctx.db
    .query("liveAlarms")
    .withIndex("by_owner_and_time", (q) =>
      q.eq("owner", owner).eq("hour", hour).eq("minute", minute),
    )
    .take(8);
  return rows.find((row) => row._id !== except) ?? null;
}

async function alarmsForDevice(ctx: MutationCtx, deviceId: string) {
  return await ctx.db
    .query("liveAlarms")
    .withIndex("by_deviceId", (q) => q.eq("deviceId", deviceId))
    .take(64);
}

async function assertDeviceFree(
  ctx: MutationCtx,
  deviceId: string,
  owner: string,
  nextTs: number,
  except?: Id<"liveAlarms">,
) {
  const rows = await alarmsForDevice(ctx, deviceId);
  const clash = deviceRoundClash(
    rows
      .filter((row) => row._id !== except)
      .map((row) => ({
        owner: row.owner,
        nextTs: row.nextTs,
        enabled: row.enabled,
      })),
    owner,
    nextTs,
  );
  if (clash)
    throw new ConvexError("This phone already has a pool alarm this round");
}

async function assertOwnerRoundFree(
  ctx: MutationCtx,
  owner: string,
  nextTs: number,
  except?: Id<"liveAlarms">,
) {
  const rows = await ctx.db
    .query("liveAlarms")
    .withIndex("by_owner", (q) => q.eq("owner", owner))
    .take(64);
  if (!except && rows.length >= 64)
    throw new ConvexError("Delete a challenge before adding another.");
  const others = rows.filter((row) => row._id !== except);
  const self = except ? rows.find((row) => row._id === except) : undefined;
  if (ownerRoundClash(others, nextTs, nowSeconds(), self))
    throw new ConvexError(ROUND_CLASH_MESSAGE);
}

export const mine = query({
  args: { session: v.string() },
  returns: v.union(
    v.object({
      owner: v.string(),
      alarms: v.array(alarmValidator),
    }),
    v.null(),
  ),
  handler: async (ctx, { session }) => {
    let owner: string;
    try {
      owner = await ownerFromSession(ctx, session);
    } catch {
      return null;
    }
    const alarms = await ctx.db
      .query("liveAlarms")
      .withIndex("by_owner", (q) => q.eq("owner", owner))
      .take(64);
    return {
      owner,
      alarms: alarms.map((alarm) => ({
        _id: alarm._id,
        timeZone: alarm.timeZone,
        tzOffset: alarm.tzOffset,
        hour: alarm.hour,
        minute: alarm.minute,
        days: alarm.days,
        label: alarm.label,
        activity: activityOf(alarm.activity),
        enabled: alarm.enabled,
        nextTs: alarm.nextTs,
        commitError: alarm.commitError ? alarm.commitError : null,
        committedTs: alarm.committedTs ?? null,
        armed: phoneArmed(alarm),
      })),
    };
  },
});

// Validate the edit before spending SOL. If it affects a booking, the
// first mutation leaves the schedule intact and returns the alarm time to
// cancel. The action cancels that exact alarm on-chain, records the cancel
// (see markCancelled), then runs the mutation again.
function cancellationNeeded(alarm: Doc<"liveAlarms">, now: number) {
  if ((alarm.editUntil ?? 0) > now)
    throw new ConvexError(EDIT_IN_PROGRESS_MESSAGE);
  if ((alarm.bookingUntil ?? 0) > now)
    throw new ConvexError("Booking in progress. Try again in a moment.");
  // A booking whose result is unknown may still land. Cancelling now would
  // find nothing to cancel, and the lock could land after the alarm moved.
  if (bookingUnsettled(alarm)) throw new ConvexError(CHECKING_BOOKING_MESSAGE);
  const unsure = alarm.checkTs != null && alarm.checkTs === alarm.nextTs;
  if (
    challengeLocked(alarm, now) ||
    ((alarm.bookingUntil != null || unsure) &&
      !canCancel(now, alarm.nextTs) &&
      now <= alarm.nextTs + WAKE_WINDOW_SECONDS)
  )
    throw new ConvexError(LOCKED_CHALLENGE_MESSAGE);
  if (!alarm.enabled || !canCancel(now, alarm.nextTs)) return null;
  // Also reconcile an uncertain send (e.g. an RPC timeout after landing).
  return alarm.committedTs === alarm.nextTs ||
    alarm.commitTriedAt != null ||
    alarm.bookingUntil != null ||
    unsure
    ? alarm.nextTs
    : null;
}

export const CHECKING_BOOKING_MESSAGE =
  "We're still checking this challenge's booking on Solana. Try again in a few minutes.";

const EDIT_IN_PROGRESS_MESSAGE =
  "Another change to this challenge is still going through. Try again in a moment.";

const CANCEL_UNCONFIRMED_MESSAGE =
  "Couldn't confirm the cancel on Solana yet. Your alarm wasn't changed. Try again in a few minutes.";

type Change = {
  owner: string;
  cancelTs: number | null;
  /** Set when cancelTs is: the revision of the hold this edit placed. */
  editRev?: number;
  rechecking?: boolean;
};

const changeResult = {
  owner: v.string(),
  cancelTs: v.union(v.number(), v.null()),
  editRev: v.optional(v.number()),
  rechecking: v.optional(v.boolean()),
};

/** A new revision number for this row's next check or edit. */
function nextRev(alarm: Doc<"liveAlarms">) {
  return (alarm.rev ?? 0) + 1;
}

/**
 * The edit is about to cancel the booking at cancelTs on-chain. Hold the row
 * first, so the crank can't start a booking retry while the cancel runs
 * (that retry could land after the cancel found nothing to cancel), and so
 * no other edit runs at the same time.
 */
async function holdForCancel(
  ctx: MutationCtx,
  alarm: Doc<"liveAlarms">,
  owner: string,
  cancelTs: number,
  now: number,
): Promise<Change> {
  const editRev = nextRev(alarm);
  const rechecking = alarm.checkTs === cancelTs;
  const editUntil = now + CHAIN_HOLD_SECONDS;
  await ctx.db.patch(alarm._id, {
    rev: editRev,
    editRev,
    editUntil,
    // The parent action may never return from cancelFor. Queue recovery in
    // the same transaction as the hold, before any on-chain side effect.
    checkTs: cancelTs,
    checkKind: "cancel",
    checkAfter: editUntil,
    checkHeight: rechecking ? alarm.checkHeight : undefined,
    checkRev: editRev,
  });
  return { owner, cancelTs, editRev, ...(rechecking ? { rechecking } : {}) };
}

const NO_EDIT_HOLD = { editUntil: undefined, editRev: undefined };

const CANCELLED_THEN_FAILED =
  "Your old booking was cancelled, so this challenge is now off.";

async function changeSchedule(
  ctx: ActionCtx,
  alarmId: Id<"liveAlarms"> | null,
  write: () => Promise<Change & { alarmId?: Id<"liveAlarms"> }>,
): Promise<number[]> {
  const first = await write();
  const { owner, cancelTs, editRev } = first;
  const id = alarmId ?? first.alarmId ?? null;
  if (cancelTs != null && id && editRev != null) {
    try {
      await ctx.runAction(internal.chain.cancelFor, {
        owner,
        alarmTs: cancelTs,
        alarmId: id,
      });
    } catch (error) {
      // An interruption keeps the pre-written check. An explicit failure
      // only resolves this attempt, never an earlier uncertain cancel.
      await ctx.runMutation(internal.live.releaseEdit, {
        alarmId: id,
        editRev,
        definite: error instanceof ConvexError && !first.rechecking,
      });
      throw error instanceof ConvexError
        ? error
        : new ConvexError(CANCEL_UNCONFIRMED_MESSAGE);
    }
    // Record the cancel before trying the change again. If the second write
    // fails (a clash, too soon), the row is left off instead of showing a
    // booking that no longer exists on-chain.
    await ctx.runMutation(internal.live.markCancelled, {
      alarmId: id,
      cancelledTs: cancelTs,
      editRev,
    });
    try {
      await write();
    } catch (error) {
      const reason =
        error instanceof ConvexError && typeof error.data === "string"
          ? ` ${error.data}`
          : "";
      throw new ConvexError(`${CANCELLED_THEN_FAILED}${reason}`);
    }
  }
  return await ctx.runQuery(internal.live.ownerTimes, { owner });
}

export const markCancelled = internalMutation({
  args: {
    alarmId: v.id("liveAlarms"),
    cancelledTs: v.number(),
    /** The hold this edit placed; the result is only applied under it. */
    editRev: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { alarmId, cancelledTs, editRev }) => {
    const alarm = await ctx.db.get(alarmId);
    if (!alarm) return null;
    if (alarm.editRev !== editRev) {
      // The hold ran out and something else changed the row. The booking
      // at cancelledTs is gone either way, but don't touch the rest.
      if (alarm.committedTs === cancelledTs)
        await ctx.db.patch(alarmId, { committedTs: undefined });
      throw new ConvexError(
        "This challenge changed while its booking was being cancelled. Check it and try again.",
      );
    }
    const settled = alarm.checkTs === cancelledTs ? CLEAR_CHECK : {};
    if (alarm.nextTs !== cancelledTs) {
      await ctx.db.patch(alarmId, {
        ...settled,
        ...NO_EDIT_HOLD,
        ...(alarm.committedTs === cancelledTs ? { committedTs: undefined } : {}),
      });
      return null;
    }
    await ctx.db.patch(alarmId, {
      ...settled,
      ...NO_EDIT_HOLD,
      enabled: false,
      nextTs: 0,
      committedTs: undefined,
      commitTriedAt: undefined,
      bookingUntil: undefined,
      armed: undefined,
      commitError: "",
    });
    return null;
  },
});

/** The edit's cancel didn't go through: lift its hold, if it is still the current one. */
export const releaseEdit = internalMutation({
  args: {
    alarmId: v.id("liveAlarms"),
    editRev: v.number(),
    definite: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { alarmId, editRev, definite }) => {
    const alarm = await ctx.db.get(alarmId);
    if (alarm && alarm.editRev === editRev)
      await ctx.db.patch(alarmId, {
        ...NO_EDIT_HOLD,
        // cancelFor gives an uncertain send its own newer check revision.
        ...(definite && alarm.checkRev === editRev ? CLEAR_CHECK : {}),
      });
    return null;
  },
});

/**
 * The phone reports which staked alarm times it has armed. Only those
 * occurrences get booked, so a phone that stops syncing stops locking SKR
 * once its queued alarms run out.
 */
export const acknowledge = mutation({
  args: {
    session: v.string(),
    deviceId: v.string(),
    times: v.array(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { session, deviceId: deviceKey, times }) => {
    const owner = await ownerFromSession(ctx, session);
    const deviceId = await deviceRef(ctx, deviceKey);
    if (times.length > 256 || times.some((ts) => !Number.isSafeInteger(ts)))
      throw new ConvexError("Invalid alarm list");
    const rows = await ctx.db
      .query("liveAlarms")
      .withIndex("by_owner", (q) => q.eq("owner", owner))
      .take(64);
    for (const row of rows) {
      if (!row.enabled || row.nextTs <= 0) continue;
      // Another phone's challenge can't be armed from here. A challenge tied
      // to an old guessable id counts as untied: this signed-in wallet owns it.
      const tied = row.deviceId && !isLegacyDeviceId(row.deviceId);
      if (tied && row.deviceId !== deviceId) continue;
      if (!tied) {
        const mine = await alarmsForDevice(ctx, deviceId);
        if (
          deviceRoundClash(
            mine.map((other) => ({
              owner: other.owner,
              nextTs: other.nextTs,
              enabled: other.enabled,
            })),
            owner,
            row.nextTs,
          )
        )
          continue;
      }
      const armed = armedOccurrences(
        upcomingAlarmTimes(row.nextTs, row),
        times,
      );
      if (armed.join() !== (row.armed ?? []).join() || !tied)
        await ctx.db.patch(row._id, { armed, deviceId });
    }
    return null;
  },
});

export const writeAlarm = internalMutation({
  args: {
    session: v.string(),
    deviceId: v.string(),
    alarmId: v.union(v.id("liveAlarms"), v.null()),
    hour: v.number(),
    minute: v.number(),
    days: v.number(),
    label: v.string(),
    activity: v.optional(activityValidator),
    tzOffset: v.number(),
    timeZone: v.optional(v.string()),
  },
  returns: v.object({
    alarmId: v.id("liveAlarms"),
    ...changeResult,
  }),
  handler: async (ctx, args) => {
    const owner = await ownerFromSession(ctx, args.session);
    const deviceId = await deviceRef(ctx, args.deviceId);
    if (
      !validAlarmTime(args.hour, args.minute, args.days) ||
      !Number.isInteger(args.tzOffset) ||
      Math.abs(args.tzOffset) > 14 * 60
    ) {
      throw new ConvexError("Alarm time is invalid");
    }
    const clash = await findTime(
      ctx,
      owner,
      args.hour,
      args.minute,
      args.alarmId ?? undefined,
    );
    if (clash) throw new ConvexError("You already have an alarm at this time");
    const now = nowSeconds();
    const timeZone =
      args.timeZone && args.timeZone.length <= 64 ? args.timeZone : undefined;
    if (args.alarmId) {
      // Only the label or activity changed: the booking and the phone's
      // alarm stay as they are. Recomputing the time here would cancel the
      // booking, and within an hour of the alarm it could not be booked again.
      const existing = await ctx.db.get(args.alarmId);
      if (
        existing &&
        existing.owner === owner &&
        existing.enabled &&
        existing.nextTs > 0 &&
        existing.hour === args.hour &&
        existing.minute === args.minute &&
        existing.days === args.days &&
        existing.tzOffset === args.tzOffset &&
        existing.timeZone === timeZone
      ) {
        if ((existing.editUntil ?? 0) > now)
          throw new ConvexError(EDIT_IN_PROGRESS_MESSAGE);
        await ctx.db.patch(args.alarmId, {
          label: args.label.slice(0, 40),
          ...(args.activity !== undefined ? { activity: args.activity } : {}),
        });
        return { alarmId: args.alarmId, owner, cancelTs: null };
      }
    }
    const nextTs = nextChallengeTs(now, args.hour, args.minute, args.days, {
      timeZone,
      tzOffset: args.tzOffset,
    });
    if (nextTs == null) throw new ConvexError(TOO_SOON_MESSAGE);
    await assertDeviceFree(
      ctx,
      deviceId,
      owner,
      nextTs,
      args.alarmId ?? undefined,
    );
    await assertOwnerRoundFree(ctx, owner, nextTs, args.alarmId ?? undefined);
    const fields = {
      owner,
      deviceId,
      hour: args.hour,
      minute: args.minute,
      tzOffset: args.tzOffset,
      timeZone,
      days: args.days,
      label: args.label.slice(0, 40),
      // Missing from older apps: keep what the alarm had (math if nothing).
      ...(args.activity !== undefined ? { activity: args.activity } : {}),
      enabled: true,
      nextTs,
      commitError: "",
    };
    if (args.alarmId) {
      const existing = await ctx.db.get(args.alarmId);
      if (!existing || existing.owner !== owner)
        throw new ConvexError("No alarm to cancel");
      const cancelTs = cancellationNeeded(existing, now);
      if (cancelTs != null)
        return {
          alarmId: args.alarmId,
          ...(await holdForCancel(ctx, existing, owner, cancelTs, now)),
        };
      // Keep what this phone already armed if those times still belong to
      // the schedule; the app re-reports right after saving anyway.
      const armed =
        existing.enabled && existing.deviceId === deviceId
          ? armedOccurrences(
              upcomingAlarmTimes(nextTs, fields),
              existing.armed ?? [],
            )
          : undefined;
      await ctx.db.patch(args.alarmId, {
        ...fields,
        ...NO_EDIT_HOLD,
        armed,
        commitTriedAt: undefined,
        bookingUntil: undefined,
      });
      return { alarmId: args.alarmId, owner, cancelTs: null };
    }
    const alarmId = await ctx.db.insert("liveAlarms", fields);
    return { alarmId, owner, cancelTs: null };
  },
});

export const saveAlarm = action({
  args: {
    session: v.string(),
    deviceId: v.string(),
    alarmId: v.union(v.id("liveAlarms"), v.null()),
    hour: v.number(),
    minute: v.number(),
    days: v.number(),
    label: v.string(),
    activity: v.optional(activityValidator),
    tzOffset: v.number(),
    timeZone: v.optional(v.string()),
  },
  returns: v.array(v.number()),
  handler: async (ctx, args): Promise<number[]> =>
    changeSchedule(ctx, args.alarmId, () =>
      ctx.runMutation(internal.live.writeAlarm, args),
    ),
});

export const writeEnabled = internalMutation({
  args: {
    session: v.string(),
    deviceId: v.string(),
    alarmId: v.id("liveAlarms"),
    enabled: v.boolean(),
  },
  returns: v.object(changeResult),
  handler: async (ctx, { session, deviceId: deviceKey, alarmId, enabled }) => {
    const owner = await ownerFromSession(ctx, session);
    const deviceId = await deviceRef(ctx, deviceKey);
    const alarm = await ctx.db.get(alarmId);
    if (!alarm || alarm.owner !== owner)
      throw new ConvexError("No alarm to cancel");
    const now = nowSeconds();
    if (enabled === alarm.enabled) return { owner, cancelTs: null };
    const cancelTs = cancellationNeeded(alarm, now);
    if (cancelTs != null)
      return await holdForCancel(ctx, alarm, owner, cancelTs, now);
    const nextTs = enabled
      ? nextChallengeTs(now, alarm.hour, alarm.minute, alarm.days, alarm)
      : 0;
    if (nextTs == null) throw new ConvexError(TOO_SOON_MESSAGE);
    if (enabled) {
      await assertDeviceFree(ctx, deviceId, owner, nextTs, alarmId);
      await assertOwnerRoundFree(ctx, owner, nextTs, alarmId);
    }
    await ctx.db.patch(alarmId, {
      ...NO_EDIT_HOLD,
      enabled,
      deviceId,
      nextTs,
      commitError: enabled ? "" : alarm.commitError,
      commitTriedAt: undefined,
      bookingUntil: undefined,
      armed: undefined,
    });
    return { owner, cancelTs };
  },
});

export const setEnabled = action({
  args: {
    session: v.string(),
    deviceId: v.string(),
    alarmId: v.id("liveAlarms"),
    enabled: v.boolean(),
  },
  returns: v.array(v.number()),
  handler: async (ctx, args): Promise<number[]> =>
    changeSchedule(ctx, args.alarmId, () =>
      ctx.runMutation(internal.live.writeEnabled, args),
    ),
});

export const removeAlarm = internalMutation({
  args: {
    session: v.string(),
    alarmId: v.id("liveAlarms"),
  },
  returns: v.object(changeResult),
  handler: async (ctx, { session, alarmId }) => {
    const owner = await ownerFromSession(ctx, session);
    const alarm = await ctx.db.get(alarmId);
    if (!alarm || alarm.owner !== owner)
      throw new ConvexError("No alarm to cancel");
    const now = nowSeconds();
    const cancelTs = cancellationNeeded(alarm, now);
    if (cancelTs != null)
      return await holdForCancel(ctx, alarm, owner, cancelTs, now);
    await ctx.db.delete(alarmId);
    return { owner, cancelTs };
  },
});

export const deleteAlarm = action({
  args: { session: v.string(), alarmId: v.id("liveAlarms") },
  returns: v.array(v.number()),
  handler: async (ctx, args): Promise<number[]> =>
    changeSchedule(ctx, args.alarmId, () =>
      ctx.runMutation(internal.live.removeAlarm, args),
    ),
});

// Disconnect only revokes the app session. Scheduling consent is a separate
// wallet signature. Cancelling a position here without disabling the repeat
// would leave committedTs stale and silently rebook a later day.
export const logout = action({
  args: { session: v.string() },
  returns: v.null(),
  handler: async (ctx, { session }) => {
    await ctx.runMutation(internal.session.revoke, { session });
    return null;
  },
});

export const ownerTimes = internalQuery({
  args: { owner: v.string() },
  returns: v.array(v.number()),
  handler: async (ctx, { owner }) => {
    return await timesForOwner(ctx, owner);
  },
});

export const scheduledTimes = query({
  args: { session: v.string() },
  returns: v.object({ times: v.array(v.number()) }),
  handler: async (ctx, { session }) => {
    const owner = await ownerFromSession(ctx, session);
    return { times: await timesForOwner(ctx, owner) };
  },
});

/** Rows scanned per crank run while looking for challenges to book. */
const DUE_SCAN_LIMIT = 2000;
const DUE_BATCH = 32;

export const dueAlarms = internalQuery({
  args: { now: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("liveAlarms"),
      owner: v.string(),
      hour: v.number(),
      minute: v.number(),
      tzOffset: v.number(),
      days: v.number(),
      nextTs: v.number(),
      deviceId: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx, { now }) => {
    const soon = now + MIN_LEAD_SECONDS;
    const far = now + MAX_LEAD_SECONDS;
    // Walk soonest-first and skip rows that are already booked or backing off,
    // so a crowd of booked 06:00 alarms can't starve the ones still unbooked.
    const due = [];
    let scanned = 0;
    for await (const row of ctx.db
      .query("liveAlarms")
      .withIndex("by_nextTs", (q) =>
        q.gte("nextTs", soon).lte("nextTs", far),
      )) {
      scanned += 1;
      if (readyToBook(row, now)) {
        due.push({
          _id: row._id,
          owner: row.owner,
          hour: row.hour,
          minute: row.minute,
          tzOffset: row.tzOffset,
          days: row.days,
          nextTs: row.nextTs,
          deviceId: row.deviceId ?? null,
        });
      }
      if (due.length >= DUE_BATCH || scanned >= DUE_SCAN_LIMIT) break;
    }
    return due;
  },
});

export const elapsedAlarms = internalQuery({
  args: { now: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("liveAlarms"),
      owner: v.string(),
      hour: v.number(),
      minute: v.number(),
      tzOffset: v.number(),
      days: v.number(),
      nextTs: v.number(),
    }),
  ),
  handler: async (ctx, { now }) => {
    const cutoff = now - WAKE_WINDOW_SECONDS;
    const rows = await ctx.db
      .query("liveAlarms")
      .withIndex("by_nextTs", (q) => q.gte("nextTs", 1).lt("nextTs", cutoff))
      .take(64);
    return rows.map((row) => ({
      _id: row._id,
      owner: row.owner,
      hour: row.hour,
      minute: row.minute,
      tzOffset: row.tzOffset,
      days: row.days,
      nextTs: row.nextTs,
    }));
  },
});

export const reserveCommit = internalMutation({
  args: { alarmId: v.id("liveAlarms"), nextTs: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { alarmId, nextTs }) => {
    const alarm = await ctx.db.get(alarmId);
    const now = nowSeconds();
    if (!alarm || alarm.nextTs !== nextTs || !readyToBook(alarm, now))
      return false;
    // Long enough that the crank's commitFor (and any transaction it sent)
    // is over before the hold runs out. markCommit lifts it sooner.
    await ctx.db.patch(alarmId, { bookingUntil: now + CHAIN_HOLD_SECONDS });
    return true;
  },
});

export const markCommit = internalMutation({
  args: {
    alarmId: v.id("liveAlarms"),
    /** The nextTs this attempt was for; ignored if the alarm moved since. */
    nextTs: v.number(),
    uncertain: v.optional(v.boolean()),
    /** For an uncertain send: the block height after which it can't land. */
    lastValidBlockHeight: v.optional(v.number()),
    error: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { alarmId, nextTs, error, uncertain, lastValidBlockHeight },
  ) => {
    const alarm = await ctx.db.get(alarmId);
    if (!alarm || !alarm.enabled || alarm.nextTs !== nextTs) {
      // The holds should make this impossible. If a lock may have landed for
      // an alarm that moved, say so loudly: it needs a manual cancel.
      if (error == null || uncertain)
        console.error("commit result for an alarm that moved", alarmId, nextTs, error);
      return null;
    }
    if (error && alarm.committedTs === nextTs) return null;
    if (error == null) {
      await ctx.db.patch(alarmId, {
        commitError: "",
        committedTs: nextTs,
        bookingUntil: undefined,
      });
    } else if (uncertain) {
      // The lock may have landed. Don't show a failure; reconcileBookings
      // reads the chain once the transaction can no longer land.
      // Until then the schedule can't change (bookingUnsettled).
      const checkRev = nextRev(alarm);
      await ctx.db.patch(alarmId, {
        commitError: "",
        bookingUntil: undefined,
        checkTs: nextTs,
        checkKind: "commit",
        checkAfter: nowSeconds() + checkDelay(lastValidBlockHeight ?? null),
        checkHeight: lastValidBlockHeight,
        checkRev,
        rev: checkRev,
      });
    } else {
      await ctx.db.patch(alarmId, {
        commitError: error,
        bookingUntil: undefined,
        commitTriedAt: nowSeconds(),
      });
    }
    return null;
  },
});

/** A blockhash lives about 60–90 seconds; read the chain after that. */
const CHECK_DELAY_SECONDS = 120;

/**
 * When to first read the chain for an unsure transaction. Without its expiry
 * height (the action was cut off), wait until nothing it sent can land.
 */
function checkDelay(lastValidBlockHeight: number | null) {
  return lastValidBlockHeight == null ? CHAIN_HOLD_SECONDS : CHECK_DELAY_SECONDS;
}

const CLEAR_CHECK = {
  checkTs: undefined,
  checkKind: undefined,
  checkAfter: undefined,
  checkHeight: undefined,
  checkRev: undefined,
};

/**
 * A cancel sent for checkTs has an unknown result, and the booking was
 * still there when we looked. Treat the row as unsure until the chain is
 * read again: the crank won't book it, and an edit cancels it again.
 */
export const markUncertain = internalMutation({
  args: {
    alarmId: v.id("liveAlarms"),
    checkTs: v.number(),
    kind: v.literal("cancel"),
    lastValidBlockHeight: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { alarmId, checkTs, kind, lastValidBlockHeight }) => {
    const alarm = await ctx.db.get(alarmId);
    if (!alarm || alarm.nextTs !== checkTs) return null;
    // A new revision: a reconcile already reading the chain for an earlier
    // cancel must not settle this one.
    const checkRev = nextRev(alarm);
    await ctx.db.patch(alarmId, {
      checkTs,
      checkKind: kind,
      checkAfter: nowSeconds() + checkDelay(lastValidBlockHeight),
      checkHeight: lastValidBlockHeight ?? undefined,
      checkRev,
      rev: checkRev,
    });
    return null;
  },
});

export const uncertainBookings = internalQuery({
  args: { now: v.number() },
  returns: v.array(
    v.object({
      _id: v.id("liveAlarms"),
      owner: v.string(),
      checkTs: v.number(),
      checkHeight: v.union(v.number(), v.null()),
      checkRev: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, { now }) => {
    const rows = await ctx.db
      .query("liveAlarms")
      .withIndex("by_checkAfter", (q) =>
        q.gte("checkAfter", 1).lte("checkAfter", now),
      )
      .take(32);
    return rows.flatMap((row) =>
      row.checkTs == null
        ? []
        : [
            {
              _id: row._id,
              owner: row.owner,
              checkTs: row.checkTs,
              checkHeight: row.checkHeight ?? null,
              checkRev: row.checkRev ?? null,
            },
          ],
    );
  },
});

export const settleCheck = internalMutation({
  args: {
    alarmId: v.id("liveAlarms"),
    checkTs: v.number(),
    /** The check this read was for; a newer check on the row is left alone. */
    checkRev: v.union(v.number(), v.null()),
    /**
     * Whether the position for checkTs exists on-chain now. null when the
     * chain could not be read, or the transaction could still land.
     */
    landed: v.union(v.boolean(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { alarmId, checkTs, checkRev, landed }) => {
    const alarm = await ctx.db.get(alarmId);
    if (
      !alarm ||
      alarm.checkTs !== checkTs ||
      (alarm.checkRev ?? null) !== checkRev
    )
      return null;
    const now = nowSeconds();
    const clear = {
      ...CLEAR_CHECK,
      ...((alarm.editUntil ?? 0) <= now ? NO_EDIT_HOLD : {}),
    };
    if (landed == null) {
      await ctx.db.patch(
        alarmId,
        now > checkTs + WAKE_WINDOW_SECONDS
          ? clear
          : { checkAfter: now + CHECK_DELAY_SECONDS },
      );
      return null;
    }
    const current = alarm.enabled && alarm.nextTs === checkTs;
    // The crank only books an alarm at least an hour ahead. Past that, say
    // plainly that this ring has no booking instead of waiting for a retry
    // that will never come. The next ring is booked as usual.
    const tooLate = checkTs < now + MIN_LEAD_SECONDS;
    if (landed) {
      await ctx.db.patch(alarmId, {
        ...clear,
        ...(current ? { committedTs: checkTs, commitError: "" } : {}),
      });
    } else if (alarm.checkKind === "cancel") {
      // The cancel landed after all. Nothing is locked for this occurrence,
      // so the crank books it again (the alarm itself never changed).
      await ctx.db.patch(alarmId, {
        ...clear,
        ...(current
          ? {
              committedTs: undefined,
              commitTriedAt: undefined,
              commitError: tooLate ? TOO_LATE_AFTER_CANCEL : "",
            }
          : alarm.committedTs === checkTs
            ? { committedTs: undefined }
            : {}),
      });
    } else {
      await ctx.db.patch(alarmId, {
        ...clear,
        ...(current
          ? {
              commitTriedAt: now,
              commitError: tooLate
                ? TOO_LATE_TO_BOOK
                : "Couldn't book this challenge yet; retrying",
            }
          : {}),
      });
    }
    return null;
  },
});

const TOO_LATE_AFTER_CANCEL =
  "Your cancel went through after all, and it's too late to book this ring again, so it has no stake. The next ring will be booked as usual.";
const TOO_LATE_TO_BOOK =
  "Couldn't book this ring in time, so it has no stake. The next ring will be booked as usual.";

export const markPush = internalMutation({
  args: {
    alarmId: v.id("liveAlarms"),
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

export const rollAlarm = internalMutation({
  args: { alarmId: v.id("liveAlarms") },
  returns: v.null(),
  handler: async (ctx, { alarmId }) => {
    const alarm = await ctx.db.get(alarmId);
    if (!alarm) return null;
    const now = nowSeconds();
    if (
      !alarm.enabled ||
      !alarm.nextTs ||
      now <= alarm.nextTs + WAKE_WINDOW_SECONDS
    )
      return null;
    if (alarm.days === 0) {
      await ctx.db.patch(alarmId, {
        enabled: false,
        nextTs: 0,
        commitError: "",
      });
      return null;
    }
    const next = nextAlarmTsForZone(
      now,
      alarm.hour,
      alarm.minute,
      alarm.days,
      alarm,
    );
    await ctx.db.patch(alarmId, {
      nextTs: next,
      commitError: "",
      commitTriedAt: undefined,
      bookingUntil: undefined,
    });
    return null;
  },
});
