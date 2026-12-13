import assert from "node:assert/strict";
import test from "node:test";
import {
  addEvent,
  chainOutcomes,
  computeStats,
  eventId,
  formatSolveTime,
  localDayKey,
  recentDays,
  type WakeEvent,
} from "../app/src/wake/stats.ts";

const DAY = 24 * 3600 * 1000;
// Fixed local "now": 22 Oct 2026, 09:00 local.
const now = new Date(2026, 9, 22, 9, 0, 0).getTime();

function wake(
  daysAgo: number,
  ok = true,
  stage: WakeEvent["stage"] = "wake",
  solveMs?: number,
): WakeEvent {
  const at = new Date(2026, 9, 22 - daysAgo, 6, 40).getTime();
  return {
    id: eventId("practice", stage, at),
    pool: "practice",
    stage,
    ok,
    at,
    solveMs,
  };
}

test('streak counts consecutive good days and survives "not yet today"', () => {
  const events = [wake(1), wake(2), wake(3), wake(5)];
  const stats = computeStats(events, now, localDayKey);
  assert.equal(stats.streak, 3);
  assert.equal(stats.best, 3);
  assert.equal(stats.wakes, 4);
  assert.equal(computeStats([wake(0), ...events], now, localDayKey).streak, 4);
});

test("a missed confirm (a check-in that never got its confirm) breaks the day", () => {
  const events = [wake(0), wake(0, false, "followup"), wake(1), wake(2)];
  const stats = computeStats(events, now, localDayKey);
  assert.equal(stats.streak, 0);
  assert.equal(stats.best, 2);
});

test("median solve time and last-7-days count", () => {
  const events = [
    wake(1, true, "wake", 30_000),
    wake(2, true, "wake", 90_000),
    wake(3, true, "wake", 60_000),
    wake(9),
  ];
  const stats = computeStats(events, now, localDayKey);
  assert.equal(stats.medianSolveSec, 60);
  assert.equal(stats.last7, 3);
});

test("history de-duplicates by alarm and stage and stays capped", () => {
  let events: WakeEvent[] = [];
  const first = wake(1);
  events = addEvent(events, first);
  events = addEvent(events, { ...first, solveMs: 9_000 });
  assert.equal(events.length, 1);
  assert.equal(events[0]!.solveMs, 9_000);
  for (let i = 0; i < 500; i += 1)
    events = addEvent(events, { ...first, id: `x${i}`, at: now - i * DAY });
  assert.equal(events.length, 400);
});

test("empty history is all zeros", () => {
  assert.deepEqual(computeStats([], now, localDayKey), {
    streak: 0,
    best: 0,
    wakes: 0,
    last7: 0,
    medianSolveSec: null,
  });
});

test("streaks are calendar days: correct across a DST change and in IST", () => {
  const saved = process.env.TZ;
  try {
    process.env.TZ = "America/New_York"; // DST ends 1 Nov 2026
    const at = (d: number, h: number) => new Date(2026, 9, d, h, 40).getTime();
    const ev = (ms: number): WakeEvent => ({
      id: String(ms),
      pool: "staked",
      stage: "wake",
      ok: true,
      at: ms,
    });
    const events = [ev(at(30, 6)), ev(at(31, 6)), ev(at(32, 6)), ev(at(33, 6))]; // 30 Oct .. 2 Nov
    assert.equal(computeStats(events, at(33, 9), localDayKey).streak, 4);
    process.env.TZ = "Asia/Kolkata";
    // 05:30 IST is 00:00 UTC: must land on the IST calendar day, not the UTC one.
    const ist = Date.UTC(2026, 9, 21, 23, 45); // 22 Oct 05:15 IST
    assert.equal(localDayKey(ist), "2026-10-22");
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("a later failure never overwrites a recorded success", () => {
  const ok: WakeEvent = {
    id: "staked:wake:1",
    pool: "staked",
    stage: "wake",
    ok: true,
    at: 1,
  };
  const late: WakeEvent = { ...ok, ok: false, at: 2 };
  assert.equal(addEvent([ok], late)[0]!.ok, true);
  assert.equal(addEvent([late], ok)[0]!.ok, true);
});

test("chain outcomes: settled positions only, dozes count against you", () => {
  const windows = { wakeSeconds: 600, followUpSeconds: 600 };
  const t = 1_800_000_000;
  const out = chainOutcomes(
    [
      { status: 1, alarmTs: t, followUpAt: t + 900 }, // awake
      { status: 3, alarmTs: t + 1, followUpAt: t + 901 }, // checked in, window closed
      { status: 3, alarmTs: t + 2, followUpAt: t + 5000 }, // checked in, still live
      { status: 2, alarmTs: t + 3, followUpAt: 0 }, // never checked in
      { status: 0, alarmTs: t + 4, followUpAt: 0 }, // committed, wake window closed
      { status: 0, alarmTs: t + 4000, followUpAt: 0 }, // still upcoming
    ],
    t + 3000,
    windows,
  );
  const summary = out.map(
    (o) => `${o.alarmTs - t}:${o.stage}:${o.ok ? "ok" : "x"}`,
  );
  assert.deepEqual(summary, [
    "0:wake:ok",
    "0:followup:ok",
    "1:wake:ok",
    "1:followup:x",
    "3:wake:x",
    "4:wake:x",
  ]);
  assert.equal(out[0]!.at, t * 1000);
});

test("re-recording the same outcome keeps the local record", () => {
  const local: WakeEvent = {
    id: "staked:wake:5",
    pool: "staked",
    stage: "wake",
    ok: true,
    at: 99,
    solveMs: 40_000,
  };
  const fromChain: WakeEvent = {
    id: "staked:wake:5",
    pool: "staked",
    stage: "wake",
    ok: true,
    at: 5000,
  };
  const events = [local];
  assert.equal(addEvent(events, fromChain), events);
});

test("formatSolveTime keeps stat tiles short", () => {
  assert.equal(formatSolveTime(null), "–");
  assert.equal(formatSolveTime(-3), "–");
  assert.equal(formatSolveTime(48), "48s");
  assert.equal(formatSolveTime(60), "1m");
  assert.equal(formatSolveTime(241), "4m 1s");
  assert.equal(formatSolveTime(725), "12m");
});

test("recent days strip: woke, dozed, none, oldest first", () => {
  const now = new Date(2026, 9, 29, 9, 0).getTime();
  const at = (daysAgo: number, hour = 7) =>
    new Date(2026, 9, 29 - daysAgo, hour, 0).getTime();
  const events: WakeEvent[] = [
    { id: "a", pool: "practice", stage: "wake", ok: true, at: at(0) },
    { id: "b", pool: "staked", stage: "wake", ok: true, at: at(1) },
    { id: "c", pool: "staked", stage: "followup", ok: false, at: at(1, 8) },
    { id: "d", pool: "staked", stage: "wake", ok: false, at: at(3) },
    { id: "e", pool: "practice", stage: "followup", ok: true, at: at(4) },
    { id: "old", pool: "practice", stage: "wake", ok: true, at: at(20) },
  ];
  const strip = recentDays(events, now, localDayKey, 7);
  assert.equal(strip.length, 7);
  assert.equal(strip[6]!.day, "2026-10-29");
  assert.equal(strip[6]!.weekday, 4);
  assert.deepEqual(
    strip.map((d) => d.mark),
    ["none", "none", "none", "dozed", "none", "dozed", "woke"],
  );
});

test("B6.2: Challenge history gives both stages the full landing margin", () => {
  const t = 1_800_000_000;
  const windows = { wakeSeconds: 600, followUpSeconds: 600 };
  const positions = [
    { status: 0, alarmTs: t, followUpAt: 0 },
    { status: 3, alarmTs: t - 900, followUpAt: t },
  ];
  for (const seconds of [601, 720]) {
    assert.deepEqual(chainOutcomes(positions, t + seconds, windows), []);
  }
  const missed = chainOutcomes(positions, t + 721, windows).filter((event) => !event.ok);
  assert.deepEqual(missed.map((event) => event.stage), ["wake", "followup"]);
});
