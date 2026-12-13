/// <reference types="vite/client" />
// Regression tests for blocking findings from a second review of the booking and scheduling code.
// They run the real actions (setEnabled, deleteAlarm, cancelFor,
// reconcileBookings) with only the Solana RPC replaced by test doubles.
import { convexTest } from "convex-test";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  ALARM_TS_OFFSET,
  OWNER_OFFSET,
  PAYER_OFFSET,
  POSITION_SIZE,
  PROGRAM_ID,
} from "./ix";
import { ROUND_SECONDS } from "./rules";

// getBlockHeight is set on each Connection instance, not its prototype, so
// it is swapped in through a small subclass.
const hooks = vi.hoisted(() => ({
  blockHeight: null as null | (() => Promise<number>),
}));
vi.mock("@solana/web3.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@solana/web3.js")>();
  class Connection extends real.Connection {
    constructor(...args: ConstructorParameters<typeof real.Connection>) {
      super(...args);
      const own = this.getBlockHeight;
      this.getBlockHeight = (...rest) =>
        hooks.blockHeight ? hooks.blockHeight() : own(...rest);
    }
  }
  return { ...real, Connection };
});

const modules = import.meta.glob("./**/*.ts");
const PHONE = `device-${"b".repeat(48)}`;
const OWNER = Keypair.generate().publicKey;
const saved = { ...process.env };

beforeEach(() => {
  process.env.CRANK_KEYPAIR = JSON.stringify(
    Array.from(Keypair.generate().secretKey),
  );
  process.env.SKR_MINT = Keypair.generate().publicKey.toBase58();
});

afterEach(() => {
  hooks.blockHeight = null;
  vi.restoreAllMocks();
  vi.useRealTimers();
  process.env = { ...saved };
});

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** A position account for alarmTs, as the program stores it. */
function position(alarmTs: number) {
  const data = Buffer.alloc(POSITION_SIZE);
  data.writeBigUInt64LE(BigInt(Math.floor(alarmTs / ROUND_SECONDS)), 8);
  data.writeBigInt64LE(BigInt(alarmTs), ALARM_TS_OFFSET);
  OWNER.toBuffer().copy(data, OWNER_OFFSET);
  OWNER.toBuffer().copy(data, PAYER_OFFSET);
  return {
    data,
    owner: PROGRAM_ID,
    lamports: 1,
    executable: false,
    rentEpoch: 0,
  };
}

async function scheduled() {
  const t = convexTest(schema, modules);
  const session = await t.mutation(internal.session.createSession, {
    owner: OWNER.toBase58(),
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
  return { t, session, alarmId: alarm._id, nextTs: alarm.nextTs, args };
}

const stored = async (
  t: ReturnType<typeof convexTest>,
  alarmId: Id<"liveAlarms">,
) => (await t.run(async (ctx) => ctx.db.get(alarmId)))!;

test("B5.1: the crank can't start a booking retry while an edit cancels", async () => {
  const { t, session, alarmId, nextTs } = await scheduled();
  // An earlier booking attempt failed and its back-off has run out, so the
  // crank would retry it on its next run.
  await t.mutation(internal.live.markCommit, {
    alarmId,
    nextTs,
    error: "Not enough SKR",
  });
  await t.run(async (ctx) => {
    await ctx.db.patch(alarmId, { commitTriedAt: nowSeconds() - 3600 });
  });
  const now = nowSeconds();
  expect(
    (await t.query(internal.live.dueAlarms, { now })).map((row) => row._id),
  ).toEqual([alarmId]);

  // The user turns the challenge off. While cancelFor reads the chain, the
  // crank runs and tries to reserve the retry.
  let reservedDuringCancel: boolean | null = null;
  let dueDuringCancel: unknown[] | null = null;
  vi.spyOn(Connection.prototype, "getAccountInfo").mockImplementation(
    async () => {
      reservedDuringCancel = await t.mutation(internal.live.reserveCommit, {
        alarmId,
        nextTs,
      });
      dueDuringCancel = await t.query(internal.live.dueAlarms, { now });
      return null; // Nothing booked on-chain yet.
    },
  );
  const times = await t.action(api.live.setEnabled, {
    session,
    deviceId: PHONE,
    alarmId,
    enabled: false,
  });

  // The retry was refused, so no lock can land after the cancel looked.
  expect(reservedDuringCancel).toBe(false);
  expect(dueDuringCancel).toEqual([]);
  expect(times).toEqual([]);
  const row = await stored(t, alarmId);
  expect([row.enabled, row.nextTs, row.bookingUntil]).toEqual([
    false,
    0,
    undefined,
  ]);
  expect(row.editUntil).toBeUndefined();
  expect(row.checkTs).toBeUndefined();
});

test("B5.1: a parent lost after cancelFor is recovered by the normal reconciliation cron", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { t, session, alarmId, nextTs, args } = await scheduled();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  const hold = await t.mutation(internal.live.writeEnabled, {
    session, deviceId: PHONE, alarmId, enabled: false,
  });
  await expect(
    t.action(api.live.saveAlarm, { ...args, alarmId, label: "renamed" }),
  ).rejects.toThrow(/still going through/);
  vi.spyOn(Connection.prototype, "getAccountInfo").mockResolvedValue(null);
  await t.action(internal.chain.cancelFor, {
    owner: hold.owner, alarmId, alarmTs: nextTs,
  });
  // No markCancelled, releaseEdit or catch handler ever runs.
  expect(await t.query(internal.live.uncertainBookings, { now: nowSeconds() })).toEqual([]);
  vi.setSystemTime(Date.now() + 15 * 60_000);
  expect(await t.query(internal.live.uncertainBookings, { now: nowSeconds() }))
    .toMatchObject([{ _id: alarmId, checkTs: nextTs, checkRev: hold.editRev }]);
  expect(await t.query(internal.live.dueAlarms, { now: nowSeconds() })).toEqual([]);
  hooks.blockHeight = async () => 600;
  vi.spyOn(Connection.prototype, "getMultipleAccountsInfo").mockResolvedValue([null]);
  await t.action(internal.chain.reconcileBookings, {});
  const row = await stored(t, alarmId);
  expect(row.committedTs).toBeUndefined();
  expect(row.checkTs).toBeUndefined();
  expect(row.editRev).toBeUndefined();
  expect(await t.query(internal.live.dueAlarms, { now: nowSeconds() }))
    .toMatchObject([{ _id: alarmId }]);
});

test("B5.1: definite failure clears only a fresh cancellation check", async () => {
  const { t, session, alarmId, nextTs } = await scheduled();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  vi.spyOn(Connection.prototype, "getAccountInfo").mockResolvedValue({
    ...position(nextTs), data: Buffer.alloc(1),
  });
  const cancel = () => t.action(api.live.deleteAlarm, { session, alarmId });
  await expect(cancel()).rejects.toThrow(/verify your booking/);
  expect((await stored(t, alarmId)).checkTs).toBeUndefined();
  await t.mutation(internal.live.markUncertain, {
    alarmId, checkTs: nextTs, kind: "cancel", lastValidBlockHeight: 500,
  });
  await expect(cancel()).rejects.toThrow(/verify your booking/);
  expect(await stored(t, alarmId)).toMatchObject({ checkTs: nextTs, checkHeight: 500 });
});

test("B5.1: a cancel that was cut off leaves the alarm unsure, not rebookable", async () => {
  const { t, session, alarmId, nextTs } = await scheduled();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  vi.spyOn(Connection.prototype, "getAccountInfo").mockRejectedValue(
    new Error("fetch failed"),
  );
  await expect(
    t.action(api.live.setEnabled, {
      session,
      deviceId: PHONE,
      alarmId,
      enabled: false,
    }),
  ).rejects.toThrow(/Couldn't confirm the cancel/);
  const row = await stored(t, alarmId);
  // Unchanged and no longer held, but not booked again until the chain is read.
  expect([row.enabled, row.nextTs, row.editUntil]).toEqual([
    true,
    nextTs,
    undefined,
  ]);
  expect([row.checkTs, row.checkKind]).toEqual([nextTs, "cancel"]);
  await t.run(async (ctx) => {
    await ctx.db.patch(alarmId, { committedTs: undefined });
  });
  expect(
    await t.query(internal.live.dueAlarms, { now: nowSeconds() }),
  ).toEqual([]);
});

test("B3.1: an older reconcile can't settle a newer unsure cancel", async () => {
  const { t, alarmId, nextTs } = await scheduled();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  // A first cancel got no answer. It can't land past block height 500.
  await t.mutation(internal.live.markUncertain, {
    alarmId,
    checkTs: nextTs,
    kind: "cancel",
    lastValidBlockHeight: 500,
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 5 * 60_000);

  // A reconcile for the first cancel reads height 510 and finds the
  // position. While that read is in flight, the user retries the delete and
  // that cancel gets no answer either: it can land until height 650. (The
  // crank key can't sign in tests, so the retry is recorded with the same
  // mutation cancelFor uses for an unknown result.)
  hooks.blockHeight = async () => 510;
  vi.spyOn(Connection.prototype, "getMultipleAccountsInfo").mockImplementation(
    async () => {
      await t.mutation(internal.live.markUncertain, {
        alarmId,
        checkTs: nextTs,
        kind: "cancel",
        lastValidBlockHeight: 650,
      });
      return [position(nextTs)];
    },
  );
  await t.action(internal.chain.reconcileBookings, {});

  // The newer check is still open, with its own expiry height.
  let row = await stored(t, alarmId);
  expect([row.checkTs, row.checkKind, row.checkHeight]).toEqual([
    nextTs,
    "cancel",
    650,
  ]);

  // Later the second cancel turns out to have landed: the booking is gone.
  vi.setSystemTime(Date.now() + 5 * 60_000);
  hooks.blockHeight = async () => 700;
  vi.mocked(Connection.prototype.getMultipleAccountsInfo).mockResolvedValue([
    null,
  ]);
  await t.action(internal.chain.reconcileBookings, {});
  row = await stored(t, alarmId);
  expect(row.checkTs).toBeUndefined();
  expect(row.committedTs).toBeUndefined();
});

test("B3.1: a cancel that lands too late to rebook says so", async () => {
  const { t, session, alarmId, nextTs } = await scheduled();
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  vi.useFakeTimers({ toFake: ["Date"] });
  // 61 minutes before the alarm, a cancel gets no answer.
  vi.setSystemTime((nextTs - 61 * 60) * 1000);
  await t.mutation(internal.live.markUncertain, {
    alarmId,
    checkTs: nextTs,
    kind: "cancel",
    lastValidBlockHeight: 500,
  });
  // 121 seconds later it can no longer land, and the position is gone.
  vi.setSystemTime((nextTs - 61 * 60 + 121) * 1000);
  hooks.blockHeight = async () => 600;
  vi.spyOn(Connection.prototype, "getMultipleAccountsInfo").mockResolvedValue([
    null,
  ]);
  await t.action(internal.chain.reconcileBookings, {});

  const mine = (await t.query(api.live.mine, { session }))!.alarms[0];
  expect(mine.enabled).toBe(true);
  expect(mine.committedTs).toBeNull();
  // Within the hour it can't be booked again, and the app says so.
  expect(mine.commitError).toMatch(/too late to book this ring/);
  expect(
    await t.query(internal.live.dueAlarms, { now: nowSeconds() }),
  ).toEqual([]);
});

test("the device-id clean-up reaches raw keys behind many old-format rows", async () => {
  vi.useFakeTimers();
  const t = convexTest(schema, modules);
  const strong = `device-${"f".repeat(48)}`;
  await t.run(async (ctx) => {
    const practice = {
      hour: 7,
      minute: 0,
      days: 127,
      label: "p",
      enabled: true,
      nextTs: 1,
    };
    // More old guessable ids than one run reads; they sort first.
    for (let i = 0; i < 1100; i += 1)
      await ctx.db.insert("mockAlarms", {
        ...practice,
        deviceId: `device-1733900000000-${i}`,
      });
    await ctx.db.insert("mockAlarms", { ...practice, deviceId: strong });
  });
  await t.mutation(internal.device.hashStoredIds, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const left = await t.run(async (ctx) =>
    ctx.db
      .query("mockAlarms")
      .withIndex("by_device", (q) => q.eq("deviceId", strong))
      .collect(),
  );
  expect(left).toEqual([]);
});
