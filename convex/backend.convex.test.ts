/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { internal, api } from "./_generated/api";
import schema from "./schema";
import type { Id } from "./_generated/dataModel";
import {
  PRICE_MAX_AGE_MS,
  VS_CURRENCIES,
  parseSimplePrice,
} from "./marketBrief";

const modules = import.meta.glob("./**/*.ts");

const checkRev = async (
  t: ReturnType<typeof convexTest>,
  alarmId: Id<"liveAlarms">,
) => (await t.run(async (ctx) => ctx.db.get(alarmId)))?.checkRev ?? null;

const PHONE = `device-${"a".repeat(48)}`;
const OTHER_PHONE = `device-${"b".repeat(48)}`;

test("only one cold refresh runs and an expired quote is never a fallback", async () => {
  const t = convexTest(schema, modules);
  const reserve = () => t.mutation(internal.prices.reserveRefresh, {});
  const row = { usd: 1, inr: 80 };
  const snapshot = parseSimplePrice(
    { seeker: row, solana: row, bitcoin: row },
    Date.now() - PRICE_MAX_AGE_MS,
  );
  await t.mutation(internal.prices.writeCache, snapshot);
  const pair = await Promise.all([reserve(), reserve()]);
  expect(pair.filter((item) => item.fetchAt != null)).toHaveLength(1);
  expect(pair.every((item) => !item.cached)).toBe(true);
  const fresh = { ...snapshot, fetchedAt: Date.now() };
  await t.mutation(internal.prices.writeCache, fresh);
  await t.mutation(internal.prices.writeCache, snapshot);
  expect(await t.query(api.prices.latest)).toEqual(fresh);
  expect(await reserve()).toEqual({ cached: fresh, fetchAt: null });
});

test("latest sends USD plus the asked currency only", async () => {
  const t = convexTest(schema, modules);
  expect(await t.query(api.prices.latest, { currency: "eur" })).toBeNull();
  const row = { usd: 1, inr: 80, eur: 0.9, jpy: 150 };
  const snapshot = parseSimplePrice(
    { seeker: row, solana: row, bitcoin: row },
    Date.now(),
  );
  await t.mutation(internal.prices.writeCache, snapshot);
  const eur = await t.query(api.prices.latest, { currency: "eur" });
  expect(eur?.seeker.prices).toEqual({ eur: 0.9 });
  expect(eur?.seeker.usd).toBe(1);
  const usdOnly = await t.query(api.prices.latest, { currency: "usd" });
  expect(usdOnly?.bitcoin.prices).toEqual({});
  const unknown = await t.query(api.prices.latest, { currency: "xau" });
  expect(unknown?.bitcoin.prices).toEqual({});
  // Old app builds pass no currency and get the stored row as before.
  expect(await t.query(api.prices.latest, {})).toEqual(snapshot);
});

test("a refresh asks CoinGecko for every allowlisted currency in one call", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("COINGECKO_API_KEY", "test-key");
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/simple/price")) {
        const row = { usd: 1, inr: 80, eur: 0.9, usd_24h_change: 2 };
        return new Response(
          JSON.stringify({ seeker: row, solana: row, bitcoin: row }),
        );
      }
      return new Response(JSON.stringify([]));
    }),
  );
  try {
    const first = await t.action(api.prices.refresh, {});
    expect(first?.seeker.prices).toEqual({ inr: 80, eur: 0.9 });
    const simple = urls.filter((url) => url.includes("/simple/price"));
    expect(simple).toHaveLength(1);
    expect(new URL(simple[0]).searchParams.get("vs_currencies")).toBe(
      VS_CURRENCIES,
    );
    expect(simple[0]).not.toContain("test-key");
    // Any currency is then served from the cache with no new request.
    await t.fetch("/coingecko/prices?currency=jpy");
    await t.fetch("/coingecko/prices?currency=eur");
    expect(urls.filter((url) => url.includes("/simple/price"))).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

test("proxy returns a non-cacheable error when quotes are unavailable", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("COINGECKO_API_KEY", "");
  try {
    const response = await t.fetch("/coingecko/prices");
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "prices unavailable" });
  } finally {
    vi.unstubAllEnvs();
  }
});

async function scheduled() {
  const t = convexTest(schema, modules);
  const session = await t.mutation(internal.session.createSession, {
    owner: "alice",
  });
  const other = await t.mutation(internal.session.createSession, {
    owner: "bob",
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
  const mine = await t.query(api.live.mine, { session });
  const alarm = mine!.alarms[0];
  return {
    t,
    args,
    session,
    other,
    times,
    alarmId: alarm._id,
    nextTs: alarm.nextTs,
  };
}

test("repeat schedule survives offline and a different session cannot change it", async () => {
  const { t, args, session, other, times, alarmId, nextTs } = await scheduled();
  expect(times).toEqual([0, 1, 2, 3].map((day) => nextTs + day * 86400));
  expect(
    (await t.query(api.live.mine, { session: other }))?.alarms,
  ).toHaveLength(0);
  await expect(
    t.action(api.live.deleteAlarm, { session: other, alarmId }),
  ).rejects.toThrow(/No alarm/);
  await expect(
    t.action(api.live.setEnabled, {
      session: other,
      deviceId: OTHER_PHONE,
      alarmId,
      enabled: false,
    }),
  ).rejects.toThrow(/No alarm/);
  for (const invalid of [
    { minute: NaN },
    { days: 128 },
    { hour: 1.2 },
    { tzOffset: Infinity },
  ]) {
    await expect(
      t.action(api.live.saveAlarm, { ...args, ...invalid }),
    ).rejects.toThrow(/invalid/);
  }
  await t.action(api.live.logout, { session });
  expect(await t.query(api.live.mine, { session })).toBeNull();
  await expect(
    t.action(api.live.deleteAlarm, { session, alarmId }),
  ).rejects.toThrow(/Sign in/);
});

test("booking reserves the alarm, a failed cancellation preserves it and a recorded cancel turns it off", async () => {
  const { t, session, args, times, alarmId, nextTs } = await scheduled();
  await t.mutation(api.live.acknowledge, {
    session,
    deviceId: PHONE,
    times,
  });
  const booking = { alarmId, nextTs };
  const remove = { session, alarmId };
  expect(await t.mutation(internal.live.reserveCommit, booking)).toBe(true);
  expect(await t.mutation(internal.live.reserveCommit, booking)).toBe(false);
  await expect(t.action(api.live.deleteAlarm, remove)).rejects.toThrow(
    /Booking in progress/,
  );
  await t.mutation(internal.live.markCommit, { ...booking, error: null });
  // First pass returns a cancellation request without removing the alarm,
  // and holds the alarm while the cancel runs.
  const removal = await t.mutation(internal.live.removeAlarm, remove);
  expect(removal).toEqual({ owner: "alice", cancelTs: nextTs, editRev: 1 });
  const disable = { ...remove, deviceId: args.deviceId, enabled: false };
  await expect(t.mutation(internal.live.writeEnabled, disable)).rejects.toThrow(
    /still going through/,
  );
  await t.mutation(internal.live.releaseEdit, {
    alarmId,
    editRev: removal.editRev!,
  });
  const disabling = await t.mutation(internal.live.writeEnabled, disable);
  expect(disabling.cancelTs).toBe(nextTs);
  await t.mutation(internal.live.releaseEdit, {
    alarmId,
    editRev: disabling.editRev!,
  });
  const edit = { ...args, alarmId, minute: (args.minute + 1) % 60 };
  const editing = await t.mutation(internal.live.writeAlarm, edit);
  expect(editing.cancelTs).toBe(nextTs);
  expect(
    (await t.query(api.live.mine, { session }))!.alarms[0].committedTs,
  ).toBe(nextTs);
  // A cancel for some other time leaves the booking alone.
  await t.mutation(internal.live.markCancelled, {
    alarmId,
    cancelledTs: nextTs - 1,
    editRev: editing.editRev!,
  });
  expect(
    (await t.query(api.live.mine, { session }))!.alarms[0].committedTs,
  ).toBe(nextTs);
  const final = await t.mutation(internal.live.writeEnabled, disable);
  await t.mutation(internal.live.markCancelled, {
    alarmId,
    cancelledTs: nextTs,
    editRev: final.editRev!,
  });
  expect(await t.mutation(internal.live.reserveCommit, booking)).toBe(false);
  const mine = await t.query(api.live.mine, { session });
  expect(mine!.alarms[0].enabled).toBe(false);
  expect(mine!.alarms[0].committedTs).toBeNull();
  // The retried write now goes through without another cancel.
  expect((await t.mutation(internal.live.writeEnabled, disable)).cancelTs).toBe(
    null,
  );
});

test("a delayed roll cannot disable a newly rescheduled one-off", async () => {
  const { t, session, args, alarmId, nextTs } = await scheduled();
  await t.action(api.live.saveAlarm, { ...args, alarmId, days: 0 });
  await t.mutation(internal.live.rollAlarm, { alarmId });
  expect((await t.query(api.live.mine, { session }))!.alarms[0].nextTs).toBe(
    nextTs,
  );
});

test("issue 3: if the change fails after the cancel, the challenge is off, not a phantom booking", async () => {
  const { t, session, args, alarmId, nextTs } = await scheduled();
  // A second challenge, half a day later.
  const later = new Date((nextTs + 12 * 3600) * 1000);
  await t.action(api.live.saveAlarm, {
    ...args,
    hour: later.getUTCHours(),
    minute: later.getUTCMinutes(),
  });
  await t.mutation(api.live.acknowledge, {
    session,
    deviceId: PHONE,
    times: [nextTs],
  });
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  // What saveAlarm does after cancelFor succeeds on-chain:
  const { editRev } = await t.mutation(internal.live.writeEnabled, {
    session,
    deviceId: PHONE,
    alarmId,
    enabled: false,
  });
  await t.mutation(internal.live.markCancelled, {
    alarmId,
    cancelledTs: nextTs,
    editRev: editRev!,
  });
  // Moving onto the other challenge's time fails...
  await expect(
    t.mutation(internal.live.writeAlarm, {
      ...args,
      alarmId,
      hour: later.getUTCHours(),
      minute: later.getUTCMinutes(),
    }),
  ).rejects.toThrow(/already have an alarm/);
  // ...and the row no longer claims a booking that was cancelled.
  const row = (await t.query(api.live.mine, { session }))!.alarms.find(
    (alarm) => alarm._id === alarmId,
  )!;
  expect(row.enabled).toBe(false);
  expect(row.committedTs).toBeNull();
  expect(row.nextTs).toBe(0);
});

test("issue 1: only occurrences the phone armed get booked", async () => {
  const { t, session, times, alarmId, nextTs } = await scheduled();
  const now = nextTs - 2 * 3600;
  const due = () => t.query(internal.live.dueAlarms, { now });
  expect(await due()).toEqual([]);
  expect((await t.query(api.live.mine, { session }))!.alarms[0].armed).toBe(
    false,
  );
  // Another phone of the same wallet can't arm this phone's challenge.
  await t.mutation(api.live.acknowledge, {
    session,
    deviceId: OTHER_PHONE,
    times,
  });
  expect(await due()).toEqual([]);
  // Times that aren't occurrences of the schedule are ignored.
  await t.mutation(api.live.acknowledge, {
    session,
    deviceId: PHONE,
    times: [nextTs + 1, nextTs + 4 * 86400],
  });
  expect(await due()).toEqual([]);
  await t.mutation(api.live.acknowledge, { session, deviceId: PHONE, times });
  expect((await due()).map((row) => row._id)).toEqual([alarmId]);
  // After the 4 armed days, the next day is not booked until the phone syncs.
  await t.run(async (ctx) => {
    await ctx.db.patch(alarmId, { nextTs: nextTs + 4 * 86400 });
  });
  expect(
    await t.query(internal.live.dueAlarms, { now: now + 4 * 86400 }),
  ).toEqual([]);
  await expect(
    t.mutation(api.live.acknowledge, {
      session,
      deviceId: PHONE,
      times: Array.from({ length: 257 }, (_, i) => i),
    }),
  ).rejects.toThrow(/Invalid/);
  await expect(
    t.mutation(api.live.acknowledge, { session, deviceId: "phone-a", times }),
  ).rejects.toThrow(/Update the app/);
});

test("issue 5: an unknown booking result is not shown as failed and is settled from the chain", async () => {
  const { t, session, times, alarmId, nextTs } = await scheduled();
  await t.mutation(api.live.acknowledge, { session, deviceId: PHONE, times });
  const now = nextTs - 2 * 3600;
  await t.mutation(internal.live.reserveCommit, { alarmId, nextTs });
  await t.mutation(internal.live.markCommit, {
    alarmId,
    nextTs,
    error: "Couldn't book this challenge yet; retrying",
    uncertain: true,
  });
  let row = (await t.query(api.live.mine, { session }))!.alarms[0];
  expect(row.commitError).toBeNull();
  expect(row.committedTs).toBeNull();
  // Not booked again while the result is unknown.
  expect(await t.query(internal.live.dueAlarms, { now })).toEqual([]);
  // The lock may still land, so the schedule can't change yet.
  await expect(
    t.mutation(internal.live.removeAlarm, { session, alarmId }),
  ).rejects.toThrow(/still checking/);
  // With no expiry height, the chain is read only once nothing sent can land.
  expect(
    await t.query(internal.live.uncertainBookings, {
      now: Math.floor(Date.now() / 1000) + 600,
    }),
  ).toEqual([]);
  const pending = await t.query(internal.live.uncertainBookings, {
    now: Math.floor(Date.now() / 1000) + 900,
  });
  expect(pending).toEqual([
    { _id: alarmId, owner: "alice", checkTs: nextTs, checkHeight: null, checkRev: 1 },
  ]);
  await t.mutation(internal.live.settleCheck, {
    alarmId,
    checkTs: nextTs,
    checkRev: await checkRev(t, alarmId),
    landed: true,
  });
  row = (await t.query(api.live.mine, { session }))!.alarms[0];
  expect(row.committedTs).toBe(nextTs);
  expect(row.commitError).toBeNull();
  expect(
    await t.query(internal.live.uncertainBookings, {
      now: Math.floor(Date.now() / 1000) + 600,
    }),
  ).toEqual([]);
});

test("issue 5: a booking that never landed retries later with a message", async () => {
  const { t, session, times, alarmId, nextTs } = await scheduled();
  await t.mutation(api.live.acknowledge, { session, deviceId: PHONE, times });
  await t.mutation(internal.live.markCommit, {
    alarmId,
    nextTs,
    error: "x",
    uncertain: true,
  });
  // A failed chain read keeps the check open.
  await t.mutation(internal.live.settleCheck, {
    alarmId,
    checkTs: nextTs,
    checkRev: await checkRev(t, alarmId),
    landed: null,
  });
  expect(
    await t.query(internal.live.uncertainBookings, {
      now: Math.floor(Date.now() / 1000) + 600,
    }),
  ).toHaveLength(1);
  await t.mutation(internal.live.settleCheck, {
    alarmId,
    checkTs: nextTs,
    checkRev: await checkRev(t, alarmId),
    landed: false,
  });
  const row = (await t.query(api.live.mine, { session }))!.alarms[0];
  expect(row.committedTs).toBeNull();
  expect(row.commitError).toMatch(/retrying/);
  // Backs off first, then is bookable again.
  expect(
    await t.query(internal.live.dueAlarms, {
      now: Math.floor(Date.now() / 1000) + 60,
    }),
  ).toEqual([]);
  expect(
    await t.query(internal.live.dueAlarms, {
      now: Math.floor(Date.now() / 1000) + 700,
    }),
  ).toHaveLength(1);
});

test("an alarm push only advertises a booked stake and opens the staked ring", async () => {
  const { t, args, alarmId, nextTs } = await scheduled();
  await t.mutation(api.push.register, {
    deviceId: args.deviceId,
    session: args.session,
    token: "ExpoPushToken[test]",
  });
  const jobs = () => t.query(internal.push.dueJobs, { now: nextTs + 150 });
  expect(await jobs()).toEqual([]);
  await t.mutation(internal.live.markCommit, { alarmId, nextTs, error: null });
  expect((await jobs())[0].url).toBe("/ring?pool=real");
});
