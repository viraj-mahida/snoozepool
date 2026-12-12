/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { internal, api } from "./_generated/api";
import schema from "./schema";
import { forCurrency, parseSimplePrice } from "./marketBrief";
import { SESSION_MS } from "./session";
import { storedDeviceId } from "./device";

const modules = import.meta.glob("./**/*.ts");
const PHONE = `device-${"a".repeat(48)}`;
const THIEF = `device-${"c".repeat(48)}`;
const TOKEN = "ExpoPushToken[test]";

test("sessions expire, and revoke removes every row for the token", async () => {
  const t = convexTest(schema, modules);
  const session = await t.mutation(internal.session.createSession, {
    owner: "alice",
  });
  expect(await t.query(api.session.me, { session })).toEqual({
    owner: "alice",
  });
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("sessions").first())!;
    expect(row.expiresAt).toBeGreaterThan(Date.now() + SESSION_MS - 60_000);
    await ctx.db.patch(row._id, { expiresAt: Date.now() - 1 });
  });
  expect(await t.query(api.session.me, { session })).toBeNull();
  await expect(
    t.query(api.live.scheduledTimes, { session }),
  ).rejects.toThrow(/Sign in/);

  const fresh = await t.mutation(internal.session.createSession, {
    owner: "alice",
  });
  // A duplicate row for the same token (should never happen) is revoked too.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("sessions").order("desc").first())!;
    await ctx.db.insert("sessions", {
      tokenHash: row.tokenHash,
      owner: "alice",
      expiresAt: Date.now() + 1000_000,
    });
  });
  await t.mutation(internal.session.revoke, { session: fresh });
  expect(await t.query(api.session.me, { session: fresh })).toBeNull();
  expect(
    await t.run((ctx) => ctx.db.query("sessions").collect()),
  ).toHaveLength(0);
});

test("expired nonces and sessions are deleted by the cron", async () => {
  const t = convexTest(schema, modules);
  await t.run(async (ctx) => {
    for (let i = 0; i < 5; i += 1)
      await ctx.db.insert("loginNonces", { nonce: `old${i}`, expiresAt: 1 });
    await ctx.db.insert("sessions", { tokenHash: "old", owner: "a", expiresAt: 1 });
    // An older-build row with no expiry, created just now: gets a date, stays.
    await ctx.db.insert("sessions", { tokenHash: "legacy", owner: "b" });
  });
  // challenge() also clears a few on its way.
  await t.mutation(api.session.challenge, {});
  expect(await t.mutation(internal.session.collectExpired, {})).toEqual({
    nonces: 1,
    sessions: 1,
  });
  const left = await t.run(async (ctx) => ({
    nonces: await ctx.db.query("loginNonces").collect(),
    sessions: await ctx.db.query("sessions").collect(),
  }));
  expect(left.nonces).toHaveLength(1);
  expect(left.sessions.map((row) => row.tokenHash)).toEqual(["legacy"]);
  expect(left.sessions[0].expiresAt).toBeGreaterThan(Date.now());
});

test("a nonce is used once, and only after a good signature", async () => {
  const t = convexTest(schema, modules);
  const { nonce } = await t.mutation(api.session.challenge, {});
  const session = await t.mutation(internal.session.redeemNonce, {
    nonce,
    owner: "alice",
  });
  expect(await t.query(api.session.me, { session })).toEqual({
    owner: "alice",
  });
  await expect(
    t.mutation(internal.session.redeemNonce, { nonce, owner: "alice" }),
  ).rejects.toThrow(/expired/);
});

test("a push token can't be moved to another device or wallet", async () => {
  const t = convexTest(schema, modules);
  const alice = await t.mutation(internal.session.createSession, {
    owner: "alice",
  });
  const mallory = await t.mutation(internal.session.createSession, {
    owner: "mallory",
  });
  await t.mutation(api.push.register, {
    deviceId: PHONE,
    token: TOKEN,
    session: alice,
  });
  await t.mutation(api.push.register, {
    deviceId: THIEF,
    token: TOKEN,
    session: mallory,
  });
  await t.mutation(api.push.register, {
    deviceId: THIEF,
    token: TOKEN,
    session: null,
  });
  const rows = () => t.run((ctx) => ctx.db.query("pushTokens").collect());
  expect((await rows()).map((row) => [row.deviceId, row.owner])).toEqual([
    [await storedDeviceId(PHONE), "alice"],
  ]);
  // The same wallet signed in on a reinstalled app can take it back.
  await t.mutation(api.push.register, {
    deviceId: THIEF,
    token: TOKEN,
    session: alice,
  });
  expect((await rows())[0].deviceId).toBe(await storedDeviceId(THIEF));
  await expect(
    t.mutation(api.push.register, {
      deviceId: "phone-a",
      token: TOKEN,
      session: null,
    }),
  ).rejects.toThrow(/Update the app/);
});

test("practice alarms need a strong device id, and old ids can be moved once", async () => {
  const t = convexTest(schema, modules);
  const alarm = {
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
  await expect(
    t.mutation(api.pool.saveAlarm, { ...alarm, deviceId: "device-1-2" }),
  ).rejects.toThrow(/Update the app/);
  expect(await t.query(api.pool.mine, { deviceId: "device-1-2" })).toEqual({
    alarms: [],
  });
  const legacy = "device-1733900000000-12345";
  await t.run(async (ctx) => {
    await ctx.db.insert("mockAlarms", {
      deviceId: legacy,
      hour: 7,
      minute: 0,
      days: 127,
      label: "old",
      enabled: true,
      nextTs: 0,
    });
  });
  await t.mutation(api.device.adoptDevice, { from: legacy, to: PHONE });
  expect(
    (await t.query(api.pool.mine, { deviceId: PHONE })).alarms,
  ).toHaveLength(1);
  // A strong id can't be taken over this way.
  await expect(
    t.mutation(api.device.adoptDevice, { from: PHONE, to: THIEF }),
  ).rejects.toThrow(/Nothing to move/);
});

test("the price endpoint serves a fresh cache without a refresh", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("COINGECKO_API_KEY", "");
  try {
    const row = { usd: 1, inr: 80 };
    const snapshot = parseSimplePrice(
      { seeker: row, solana: row, bitcoin: row },
      Date.now(),
    );
    await t.mutation(internal.prices.writeCache, snapshot);
    const response = await t.fetch("/coingecko/prices");
    expect(response.status).toBe(200);
    // Without ?currency the shape is unchanged: USD and INR, no extra map.
    expect(await response.json()).toEqual(forCurrency(snapshot, null));
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the price endpoint adds one allowlisted currency and rejects others", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("COINGECKO_API_KEY", "");
  try {
    const row = { usd: 1, inr: 80, eur: 0.9, jpy: 150 };
    const snapshot = parseSimplePrice(
      { seeker: row, solana: row, bitcoin: row },
      Date.now(),
    );
    await t.mutation(internal.prices.writeCache, snapshot);
    const eur = await t.fetch("/coingecko/prices?currency=EUR");
    expect(eur.status).toBe(200);
    const body = await eur.json();
    expect(body.seeker).toEqual({
      usd: 1,
      inr: 80,
      prices: { eur: 0.9 },
      change24h: null,
      change7d: null,
    });
    const usd = await t.fetch("/coingecko/prices?currency=usd");
    expect((await usd.json()).seeker.prices).toEqual({});
    for (const bad of ["xau", "btc", "eur,jpy", "", "../x"]) {
      const response = await t.fetch(
        `/coingecko/prices?currency=${encodeURIComponent(bad)}`,
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(await response.json()).toEqual({ error: "unsupported currency" });
    }
  } finally {
    vi.unstubAllEnvs();
  }
});
