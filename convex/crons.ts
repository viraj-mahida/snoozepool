import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.interval(
  "finalize missed alarms",
  { minutes: 5 },
  internal.chain.finalizeMissed,
  {},
);
crons.interval(
  "advance due practice alarms",
  { minutes: 5 },
  internal.pool.advanceDue,
  {},
);
crons.interval(
  "commit live repeats",
  { minutes: 5 },
  internal.chain.commitDueRepeats,
  {},
);
crons.interval(
  "claim settled live positions",
  { minutes: 5 },
  internal.chain.claimSettled,
  {},
);
crons.interval(
  "roll elapsed live alarms",
  { minutes: 5 },
  internal.chain.rollElapsed,
  {},
);
crons.interval(
  "dispatch alarm push",
  { minutes: 5 },
  internal.push.dispatch,
  {},
);

crons.interval(
  "settle uncertain bookings",
  { minutes: 2 },
  internal.chain.reconcileBookings,
  {},
);
crons.interval(
  "delete expired sign-ins",
  { minutes: 10 },
  internal.session.collectExpired,
  {},
);

crons.interval(
  "hash stored device ids",
  { minutes: 15 },
  internal.device.hashStoredIds,
  {},
);

export default crons;
