import assert from "node:assert/strict";
import test from "node:test";
import {
  COMMIT_RETRY_SECONDS,
  EVERY_DAY,
  commitFailureMessage,
  needsCommit,
  ownerRoundClash,
  SNOOZE_DEFAULT_MINUTES,
  WEEKDAYS,
  WEEKENDS,
  clampSnoozeMinutes,
  deviceRoundClash,
  formatLastDelta,
  formatRepeat,
  nextAlarmTs,
  nextAlarmTsForZone,
  nextChallengeTs,
  nextAlarmTsInTimeZone,
  nextAlarmTsInZone,
  roundId,
  snoozeUntil,
  toggleDay,
  upcomingAlarmTimes,
} from "./rules.ts";

test("nextAlarmTs skips the current minute and honors selected days", () => {
  const mondayMorning = Math.floor(
    new Date(2026, 9, 12, 7, 0, 0, 0).getTime() / 1000,
  );
  const once = nextAlarmTs(mondayMorning, 7, 0, 0);
  assert.equal(new Date(once * 1000).getDate(), 13);

  const weekdays = nextAlarmTs(mondayMorning, 7, 0, WEEKDAYS);
  assert.equal(new Date(weekdays * 1000).getDay(), 2);

  const fridayNight = Math.floor(
    new Date(2026, 9, 16, 22, 0, 0, 0).getTime() / 1000,
  );
  const nextWeekday = nextAlarmTs(fridayNight, 7, 0, WEEKDAYS);
  assert.equal(new Date(nextWeekday * 1000).getDay(), 1);
});

test("nextAlarmTsInZone uses the phone timezone, not UTC", () => {
  const noonUtc = Math.floor(Date.UTC(2026, 9, 13, 12, 0, 0) / 1000);
  const ist = nextAlarmTsInZone(noonUtc, 7, 0, 0, -330);
  assert.equal(new Date(ist * 1000).toISOString(), "2026-10-14T01:30:00.000Z");
});

test("IANA zones keep the wall-clock time across a DST change", () => {
  const iso = (ts: number | null) => new Date((ts ?? 0) * 1000).toISOString();
  // 31 Oct 2026 08:00 EDT. New York falls back on 1 Nov.
  const sat = Math.floor(Date.UTC(2026, 9, 31, 12, 0, 0) / 1000);
  const ny = nextAlarmTsInTimeZone(sat, 6, 30, EVERY_DAY, "America/New_York");
  assert.equal(iso(ny), "2026-11-01T11:30:00.000Z"); // 06:30 EST
  // A fixed offset captured before the change rings an hour early.
  assert.equal(
    iso(nextAlarmTsInZone(sat, 6, 30, EVERY_DAY, 240)),
    "2026-11-01T10:30:00.000Z",
  );
  // Spring forward: 8 Mar 2026, the day after still lands on 06:30 EDT.
  const mar = Math.floor(Date.UTC(2026, 2, 8, 12, 0, 0) / 1000);
  assert.equal(
    iso(nextAlarmTsInTimeZone(mar, 6, 30, EVERY_DAY, "America/New_York")),
    "2026-03-09T10:30:00.000Z",
  );
  // IST has no DST and a half-hour offset.
  const noonUtc = Math.floor(Date.UTC(2026, 9, 13, 12, 0, 0) / 1000);
  assert.equal(
    iso(nextAlarmTsInTimeZone(noonUtc, 7, 0, 0, "Asia/Kolkata")),
    "2026-10-14T01:30:00.000Z",
  );
  // Weekday filter uses the local day: Mon 06:00 IST is still Sun in UTC.
  const sunEvening = Math.floor(Date.UTC(2026, 9, 18, 12, 0, 0) / 1000); // Sun 17:30 IST
  assert.equal(
    iso(nextAlarmTsInTimeZone(sunEvening, 6, 0, WEEKDAYS, "Asia/Kolkata")),
    "2026-10-19T00:30:00.000Z",
  );
});

test("zone fallback: bad IANA name uses the offset, then the runtime zone", () => {
  const noonUtc = Math.floor(Date.UTC(2026, 9, 13, 12, 0, 0) / 1000);
  assert.equal(nextAlarmTsInTimeZone(noonUtc, 7, 0, 0, "Not/AZone"), null);
  assert.equal(
    nextAlarmTsForZone(noonUtc, 7, 0, 0, {
      timeZone: "Not/AZone",
      tzOffset: -330,
    }),
    nextAlarmTsInZone(noonUtc, 7, 0, 0, -330),
  );
  assert.equal(
    nextAlarmTsForZone(noonUtc, 7, 0, 0, {}),
    nextAlarmTs(noonUtc, 7, 0, 0),
  );
});

test("challenges are always saved at least 1 hour 10 minutes ahead", () => {
  const zone = { timeZone: "Asia/Kolkata" };
  // 06:10 IST on Thu 22 Oct 2026.
  const now = Math.floor(Date.UTC(2026, 9, 22, 0, 40, 0) / 1000);
  const iso = (ts: number | null) =>
    ts == null ? null : new Date(ts * 1000).toISOString();
  // 06:30 today is only 20 min away: a repeat moves to tomorrow...
  assert.equal(
    iso(nextChallengeTs(now, 6, 30, EVERY_DAY, zone)),
    "2026-10-23T01:00:00.000Z",
  );
  // ...and a one-off is refused instead of silently ringing unstaked.
  assert.equal(nextChallengeTs(now, 6, 30, 0, zone), null);
  // 08:00 is far enough away either way.
  assert.equal(
    iso(nextChallengeTs(now, 8, 0, 0, zone)),
    "2026-10-22T02:30:00.000Z",
  );
});

test("a challenge saved just over an hour ahead is refused so the crank can still book it", () => {
  const zone = { timeZone: "Asia/Kolkata" };
  // 06:10 IST on Thu 22 Oct 2026.
  const now = Math.floor(Date.UTC(2026, 9, 22, 0, 40, 0) / 1000);
  const iso = (ts: number | null) =>
    ts == null ? null : new Date(ts * 1000).toISOString();
  // 07:11 is 61 min away: too close for the 5-minute booking job...
  assert.equal(nextChallengeTs(now, 7, 11, 0, zone), null);
  // ...a daily repeat moves to tomorrow...
  assert.equal(
    iso(nextChallengeTs(now, 7, 11, EVERY_DAY, zone)),
    "2026-10-23T01:41:00.000Z",
  );
  // ...and 07:20, exactly 1h10m away, is fine.
  assert.equal(
    iso(nextChallengeTs(now, 7, 20, 0, zone)),
    "2026-10-22T01:50:00.000Z",
  );
});

test("repeat labels cover the usual clock-app presets", () => {
  assert.equal(formatRepeat(0), "Once");
  assert.equal(formatRepeat(EVERY_DAY), "Every day");
  assert.equal(formatRepeat(WEEKDAYS), "Weekdays");
  assert.equal(formatRepeat(WEEKENDS), "Weekends");
  assert.equal(formatRepeat(toggleDay(0, 1) | toggleDay(0, 3)), "Mon · Wed");
  assert.equal(formatLastDelta(20), "Last 12h · +20 SKR");
  assert.equal(formatLastDelta(-10), "Last 12h · -10 SKR");
  assert.equal(formatLastDelta(0), "Last 12h · even");
});

test("one phone cannot farm a round with two wallets", () => {
  const alarmTs = Math.floor(Date.UTC(2026, 9, 13, 6, 30, 0) / 1000);
  const later = alarmTs + 10 * 60;
  assert.equal(roundId(alarmTs), roundId(later));
  assert.equal(
    deviceRoundClash(
      [{ owner: "walletA", nextTs: alarmTs, enabled: true }],
      "walletB",
      later,
    ),
    true,
  );
  assert.equal(
    deviceRoundClash(
      [{ owner: "walletA", nextTs: alarmTs, enabled: true }],
      "walletA",
      later,
    ),
    false,
  );
});

test("practice snooze matches phone clocks: 9 minutes, 1–15, no cap", () => {
  assert.equal(SNOOZE_DEFAULT_MINUTES, 9);
  assert.equal(clampSnoozeMinutes(undefined), 9);
  assert.equal(clampSnoozeMinutes(10), 10);
  assert.equal(clampSnoozeMinutes(0), 1);
  assert.equal(clampSnoozeMinutes(30), 15);
  assert.equal(snoozeUntil(1_000, 9), 1_000 + 9 * 60);
  assert.equal(snoozeUntil(snoozeUntil(1_000, 9), 9), 1_000 + 18 * 60);
});

test("free repeats stay armed for days without the server, across DST", () => {
  // Weekdays 07:00 in New York, from 01:00 Friday 30 Oct 2026 (DST ends 1 Nov).
  const alarm = {
    hour: 7,
    minute: 0,
    days: WEEKDAYS,
    timeZone: "America/New_York",
  };
  const first = nextAlarmTsForZone(
    Math.floor(Date.UTC(2026, 9, 30, 5, 0, 0) / 1000),
    7,
    0,
    WEEKDAYS,
    alarm,
  );
  const times = upcomingAlarmTimes(first, alarm);
  assert.equal(times.length, 4);
  const local = times.map((ts) =>
    new Date(ts * 1000).toLocaleString("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
  );
  assert.deepEqual(local, ["Fri 07:00", "Mon 07:00", "Tue 07:00", "Wed 07:00"]);
  // A one-off has only its own ring.
  assert.deepEqual(upcomingAlarmTimes(first, { ...alarm, days: 0 }), [first]);
});

test("the crank books each challenge once and backs off failures", () => {
  const now = 1_800_000_000;
  const at = now + 2 * 60 * 60;
  assert.equal(needsCommit({ enabled: true, nextTs: at }, now), true);
  assert.equal(needsCommit({ enabled: false, nextTs: at }, now), false);
  // Already booked for this ring: skipped, so it can't crowd out unbooked rows.
  assert.equal(needsCommit({ enabled: true, nextTs: at, committedTs: at }, now), false);
  // Booked for an older ring (the alarm rolled or was edited): book again.
  assert.equal(
    needsCommit({ enabled: true, nextTs: at, committedTs: at - 86_400 }, now),
    true,
  );
  // Failed a minute ago: wait; failed long ago: retry.
  assert.equal(needsCommit({ enabled: true, nextTs: at, commitTriedAt: now - 60 }, now), false);
  assert.equal(
    needsCommit({ enabled: true, nextTs: at, commitTriedAt: now - COMMIT_RETRY_SECONDS - 1 }, now),
    true,
  );
  // Inside the 1 h lead the program would reject it anyway.
  assert.equal(needsCommit({ enabled: true, nextTs: now + 600 }, now), false);
});

test("a wallet can't hold two challenges in one round", () => {
  const round = 41_000;
  const morning = round * 43_200 + 3_600;
  assert.equal(ownerRoundClash([{ enabled: true, nextTs: morning }], morning + 1_800), true);
  // Next round (12 h later) is fine, and so is a disabled alarm.
  assert.equal(ownerRoundClash([{ enabled: true, nextTs: morning }], morning + 43_200), false);
  assert.equal(ownerRoundClash([{ enabled: false, nextTs: morning }], morning + 1_800), false);
  assert.equal(ownerRoundClash([{ enabled: true, nextTs: 0 }], morning), false);
});

test("a challenge that already rang still holds its round", () => {
  const round = 41_511;
  const rang = round * 43_200 + 9_000; // 19:40 IST, booked and rung
  const later = round * 43_200 + 14_100; // 21:05 IST, same round
  const now = rang + 2_000;
  const done = { enabled: false, nextTs: 0, committedTs: rang };
  assert.equal(ownerRoundClash([done], later, now), true);
  // Re-enabling the same one-shot alarm later that evening clashes too.
  assert.equal(ownerRoundClash([], later, now, { committedTs: rang }), true);
  // The next round is free, and a booking that hasn't rung yet is the
  // edited row's own (cancelled by the edit), not a clash.
  assert.equal(ownerRoundClash([done], later + 43_200, now), false);
  assert.equal(ownerRoundClash([], later, rang - 10, { committedTs: rang }), false);
});

test("crank commit failures read as a short reason", () => {
  assert.equal(
    commitFailureMessage(new Error("Transaction simulation failed: custom program error: 0x177d")),
    "Not enough SKR",
  );
  assert.equal(commitFailureMessage(new Error("custom program error: 0x1771")), "Too close to the alarm to book");
  assert.equal(commitFailureMessage(new Error("fetch failed")), "Couldn't book this challenge yet; retrying");
});
