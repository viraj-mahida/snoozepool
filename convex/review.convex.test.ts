/// <reference types="vite/client" />
// Regression tests for blocking findings from a review of the booking and scheduling code.
import { convexTest } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";
import { internal, api } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";
import { LEGACY_ADOPT_UNTIL, storedDeviceId } from "./device";

const modules = import.meta.glob("./**/*.ts");

const checkRev = async (
  t: ReturnType<typeof convexTest>,
  alarmId: Id<"liveAlarms">,
) => (await t.run(async (ctx) => ctx.db.get(alarmId)))?.checkRev ?? null;
const PHONE = `device-${"a".repeat(48)}`;
const THIEF = `device-${"c".repeat(48)}`;
const LEGACY = "device-1733900000000-12345";

afterEach(() => {
  vi.useRealTimers();
});

async function booked() {
  const t = convexTest(schema, modules);
  const session = await t.mutation(internal.session.createSession, {
    owner: "alice",
  });
  const target = new Date(Date.now() + 4 * 3600_000);
  const args = {
    session,
    alarmId: null,
    deviceId: PHONE,
    hour: target.getUTCHours(),
    minute: target.getUTCMinutes(),
    days: 127,
    label: "morning",
    tzOffset: 0,
    timeZone: "UTC",
  };
  const times = await t.action(api.live.saveAlarm, args);
  const alarm = (await t.query(api.live.mine, { session }))!.alarms[0];
  await t.mutation(api.live.acknowledge, { session, deviceId: PHONE, times });
  return { t, session, args, alarmId: alarm._id, nextTs: alarm.nextTs };
}

const row = async (
  t: ReturnType<typeof convexTest>,
  session: string,
) => (await t.query(api.live.mine, { session }))!.alarms[0];

test("B5.1: while a booking's result is unknown, the schedule can't change", async () => {
  const { t, session, args, alarmId, nextTs } = await booked();
  await t.mutation(internal.live.markCommit, {
    alarmId,
    nextTs,
    error: "timeout",
    uncertain: true,
    lastValidBlockHeight: 500,
  });
  // Every change path refuses instead of cancelling a lock that may still
  // land, and nothing about the alarm moves.
  const edit = { ...args, alarmId, minute: (args.minute + 1) % 60 };
  await expect(t.mutation(internal.live.writeAlarm, edit)).rejects.toThrow(
    /still checking/,
  );
  await expect(
    t.mutation(internal.live.writeEnabled, {
      session,
      deviceId: PHONE,
      alarmId,
      enabled: false,
    }),
  ).rejects.toThrow(/still checking/);
  await expect(
    t.mutation(internal.live.removeAlarm, { session, alarmId }),
  ).rejects.toThrow(/still checking/);
  const before = await row(t, session);
  expect([before.enabled, before.nextTs]).toEqual([true, nextTs]);
  // The recheck carries the height after which the lock can't land.
  const [pending] = await t.query(internal.live.uncertainBookings, {
    now: Math.floor(Date.now() / 1000) + 600,
  });
  expect(pending.checkHeight).toBe(500);
  // Once the chain says it never landed, the edit is allowed again.
  await t.mutation(internal.live.settleCheck, {
    alarmId,
    checkTs: nextTs,
    checkRev: await checkRev(t, alarmId),
    landed: false,
  });
  expect((await t.mutation(internal.live.writeAlarm, edit)).cancelTs).toBe(
    nextTs,
  );
});

test("B3.1: an unknown cancel is rechecked, and a cancel that landed is booked again", async () => {
  const { t, session, alarmId, nextTs } = await booked();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  // cancelFor got no answer and the position was still there.
  await t.mutation(internal.live.markUncertain, {
    alarmId,
    checkTs: nextTs,
    kind: "cancel",
    lastValidBlockHeight: 700,
  });
  const later = Math.floor(Date.now() / 1000) + 600;
  expect(
    await t.query(internal.live.uncertainBookings, { now: later }),
  ).toEqual([
    {
      _id: alarmId,
      owner: "alice",
      checkTs: nextTs,
      checkHeight: 700,
      checkRev: 1,
    },
  ]);
  // Not booked again while unsure, but a retried edit still cancels it.
  expect(
    await t.query(internal.live.dueAlarms, { now: nextTs - 2 * 3600 }),
  ).toEqual([]);
  const retry = await t.mutation(internal.live.removeAlarm, {
    session,
    alarmId,
  });
  expect(retry.cancelTs).toBe(nextTs);
  // That retry's cancel also got no answer, so the edit lets go of the alarm.
  await t.mutation(internal.live.releaseEdit, {
    alarmId,
    editRev: retry.editRev!,
  });
  // The chain shows the cancel landed: no phantom booking is left.
  await t.mutation(internal.live.settleCheck, {
    alarmId,
    checkTs: nextTs,
    checkRev: await checkRev(t, alarmId),
    landed: false,
  });
  const after = await row(t, session);
  expect(after.committedTs).toBeNull();
  expect(after.commitError).toBeNull();
  expect(after.enabled).toBe(true);
  // The alarm is still on, so the crank books it again.
  expect(
    (await t.query(internal.live.dueAlarms, { now: nextTs - 2 * 3600 })).map(
      (item) => item._id,
    ),
  ).toEqual([alarmId]);
});

test("B3.1: an unknown cancel that never landed keeps the booking", async () => {
  const { t, session, alarmId, nextTs } = await booked();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  await t.mutation(internal.live.markUncertain, {
    alarmId,
    checkTs: nextTs,
    kind: "cancel",
    lastValidBlockHeight: null,
  });
  await t.mutation(internal.live.settleCheck, {
    alarmId,
    checkTs: nextTs,
    checkRev: await checkRev(t, alarmId),
    landed: true,
  });
  expect((await row(t, session)).committedTs).toBe(nextTs);
  expect(
    await t.query(internal.live.uncertainBookings, {
      now: Math.floor(Date.now() / 1000) + 600,
    }),
  ).toEqual([]);
});

test("B3.2: renaming a booked challenge keeps its booking, even close to the alarm", async () => {
  const { t, session, args, alarmId, nextTs } = await booked();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  // 30 minutes before the alarm: a new booking would be too late.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime((nextTs - 30 * 60) * 1000);
  // saveAlarm would call the chain to cancel; here it must not need to.
  await t.action(api.live.saveAlarm, { ...args, alarmId, label: "gym day" });
  const after = await row(t, session);
  expect(after.label).toBe("gym day");
  expect(after.committedTs).toBe(nextTs);
  expect(after.nextTs).toBe(nextTs);
  expect(after.armed).toBe(true);
  // A real time change still goes through the cancel.
  expect(
    (
      await t.mutation(internal.live.writeAlarm, {
        ...args,
        alarmId,
        days: 126,
      })
    ).cancelTs,
  ).toBe(nextTs);
});

test("FYEO: device keys are stored only as hashes, and old rows move on first use", async () => {
  const t = convexTest(schema, modules);
  const practice = {
    hour: 7,
    minute: 0,
    days: 127,
    label: "practice",
    alarmId: null,
    snooze: false,
    snoozeMinutes: 5,
    tzOffset: 0,
    timeZone: "UTC",
  };
  // A row from an earlier build that stored the key itself.
  await t.run(async (ctx) => {
    await ctx.db.insert("mockAlarms", {
      deviceId: PHONE,
      hour: 6,
      minute: 0,
      days: 127,
      label: "old",
      enabled: true,
      nextTs: 0,
    });
  });
  expect((await t.query(api.pool.mine, { deviceId: PHONE })).alarms).toHaveLength(1);
  await t.mutation(api.pool.saveAlarm, { ...practice, deviceId: PHONE });
  const stored = await t.run((ctx) => ctx.db.query("mockAlarms").collect());
  const hashed = await storedDeviceId(PHONE);
  expect(stored.map((item) => item.deviceId)).toEqual([hashed, hashed]);
  expect(JSON.stringify(stored)).not.toContain(PHONE);
  expect((await t.query(api.pool.mine, { deviceId: PHONE })).alarms).toHaveLength(2);
  // Knowing the stored id is not enough to act as the phone.
  await expect(
    t.mutation(api.pool.deleteAlarm, {
      deviceId: hashed,
      alarmId: stored[0]._id,
    }),
  ).rejects.toThrow(/Update the app/);
  await expect(
    t.mutation(api.pool.deleteAlarm, {
      deviceId: THIEF,
      alarmId: stored[0]._id,
    }),
  ).rejects.toThrow(/No alarm/);
});

test("FYEO: adoptDevice moves only practice alarms, only into an empty key, and only until the cutoff", async () => {
  const t = convexTest(schema, modules);
  const session = await t.mutation(internal.session.createSession, {
    owner: "alice",
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("mockAlarms", {
      deviceId: LEGACY,
      hour: 7,
      minute: 0,
      days: 127,
      label: "old",
      enabled: true,
      nextTs: 0,
    });
    await ctx.db.insert("pushTokens", {
      deviceId: LEGACY,
      token: "ExpoPushToken[old]",
    });
    await ctx.db.insert("liveAlarms", {
      owner: "alice",
      deviceId: LEGACY,
      hour: 7,
      minute: 0,
      days: 127,
      label: "challenge",
      enabled: true,
      nextTs: Math.floor(Date.now() / 1000) + 4 * 3600,
      tzOffset: 0,
      commitError: "",
    });
  });
  // After the cutoff, nothing moves.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime((LEGACY_ADOPT_UNTIL + 60) * 1000);
  await expect(
    t.mutation(api.device.adoptDevice, { from: LEGACY, to: THIEF }),
  ).rejects.toThrow(/Nothing to move/);
  vi.useRealTimers();
  await t.mutation(api.device.adoptDevice, { from: LEGACY, to: PHONE });
  const hashed = await storedDeviceId(PHONE);
  const tables = await t.run(async (ctx) => ({
    practice: await ctx.db.query("mockAlarms").collect(),
    tokens: await ctx.db.query("pushTokens").collect(),
    live: await ctx.db.query("liveAlarms").collect(),
  }));
  expect(tables.practice[0].deviceId).toBe(hashed);
  // Push tokens and challenges are not moved by the old id alone.
  expect(tables.tokens[0].deviceId).toBe(LEGACY);
  expect(tables.live[0].deviceId).toBe(LEGACY);
  // A second phone can't pull them again.
  await t.mutation(api.device.adoptDevice, { from: LEGACY, to: THIEF });
  expect(
    (await t.query(api.pool.mine, { deviceId: THIEF })).alarms,
  ).toHaveLength(0);
  // The challenge is claimed by its wallet's signed-in session instead.
  const nextTs = tables.live[0].nextTs;
  await t.mutation(api.live.acknowledge, {
    session,
    deviceId: PHONE,
    times: [nextTs],
  });
  const claimed = await t.run((ctx) => ctx.db.get(tables.live[0]._id));
  expect(claimed!.deviceId).toBe(hashed);
  expect(claimed!.armed).toEqual([nextTs]);
  // The old push token can be registered again by the new key.
  await t.mutation(api.push.register, {
    deviceId: PHONE,
    token: "ExpoPushToken[old]",
    session: null,
  });
  const token = await t.run((ctx) => ctx.db.query("pushTokens").first());
  expect(token!.deviceId).toBe(hashed);
});

test("FYEO: the clean-up cron hashes stored keys and drops old-id push tokens", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    await ctx.db.insert("mockAlarms", {
      deviceId: PHONE,
      hour: 7,
      minute: 0,
      days: 127,
      label: "x",
      enabled: true,
      nextTs: 0,
    });
    await ctx.db.insert("mockAlarms", {
      deviceId: LEGACY,
      hour: 8,
      minute: 0,
      days: 127,
      label: "y",
      enabled: true,
      nextTs: 0,
    });
    await ctx.db.insert("pushTokens", { deviceId: PHONE, token: "a" });
    await ctx.db.insert("pushTokens", { deviceId: LEGACY, token: "b" });
    await ctx.db.insert("liveAlarms", {
      owner: "alice",
      deviceId: LEGACY,
      hour: 7,
      minute: 0,
      days: 127,
      label: "c",
      enabled: true,
      nextTs: 1,
      tzOffset: 0,
      commitError: "",
      armed: [1],
    });
  });
  await t.mutation(internal.device.hashStoredIds, {});
  const hashed = await storedDeviceId(PHONE);
  const after = await t.run(async (ctx) => ({
    practice: await ctx.db.query("mockAlarms").collect(),
    tokens: await ctx.db.query("pushTokens").collect(),
    live: await ctx.db.query("liveAlarms").collect(),
  }));
  expect(after.practice.map((item) => item.deviceId).sort()).toEqual(
    [hashed, LEGACY].sort(),
  );
  expect(after.tokens.map((item) => item.deviceId)).toEqual([hashed]);
  expect(after.live[0].deviceId).toBeUndefined();
  expect(after.live[0].armed).toBeUndefined();
  // A second run has nothing left to change.
  expect(await t.mutation(internal.device.hashStoredIds, {})).toBe(0);
});
