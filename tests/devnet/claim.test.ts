/**
 * Successful devnet claim.
 *
 * `claim` is rejected until the 12 hour round has ended and every position
 * in it is final. This suite books the soonest legal alarm (at least 1 hour
 * and 90 seconds ahead), wakes one user, finalizes one miss, waits for that
 * round to end, then claims.
 *
 * Expected run:
 *   - about 75 minutes when more than an hour remains in the current
 *     round and the alarm can sit near the end of it
 *   - about 12.5 hours when less than an hour remains, because the alarm
 *     has to go in the next round and claim waits for that round to end
 *
 * The script prints the plan, including the expected wait, before it sleeps.
 */
import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  STATUS_AWAKE,
  claimIx,
  commitIx,
  checkInIx,
  confirmAwakeIx,
  decodePosition,
  finalizeIx,
  positionAddress,
} from "../../convex/ix.ts";
import {
  LEAD_BUFFER,
  MIN_LEAD,
  ROUND_SECONDS,
  SKR_MINT,
  STAKE,
  WAKE_WINDOW,
  chainNow,
  connection,
  ensureMint,
  freshStaker,
  keys,
  roundEnd,
  roundOf,
  sendIx,
  sleepUntil,
  vaultAmount,
} from "./common.ts";

test("winner claims the missed stake after the round ends", async () => {
  await ensureMint();
  const { deployer } = keys();
  const balance = await connection.getBalance(deployer.publicKey);
  assert.ok(balance > 200_000_000, `deployer needs more than 0.2 SOL, has ${balance} lamports`);

  const now = await chainNow();
  const plan = planClaim(now);
  console.log("Claim suite plan (cluster clock):");
  console.log(`  now ${now}`);
  console.log(`  alarm ${plan.alarm} in ${plan.alarm - now}s, round ${plan.roundId}`);
  console.log(`  round ends ${plan.roundEnd} in ${plan.roundEnd - now}s`);
  console.log(`  expected finish in about ${Math.ceil(plan.etaSeconds / 60)} minutes`);

  const winner = await freshStaker(STAKE);
  const loser = await freshStaker(STAKE);
  for (const user of [winner, loser]) {
    await sendIx(
      [commitIx(user.publicKey, user.publicKey, SKR_MINT, plan.alarm, plan.roundId, false)],
      [user],
      "commit",
    );
  }

  await sleepUntil(plan.alarm, "alarm");
  // One wake-up transaction: check in and confirm, one signature.
  await sendIx(
    [checkInIx(winner.publicKey, SKR_MINT, plan.roundId), confirmAwakeIx(winner.publicKey, SKR_MINT, plan.roundId)],
    [winner],
    "check_in + confirm_awake",
  );
  const winnerInfo = await connection.getAccountInfo(positionAddress(winner.publicKey, plan.roundId));
  const winnerPos = decodePosition(winnerInfo!.data);
  assert.ok(winnerPos);
  assert.equal(winnerPos.status, STATUS_AWAKE);

  await sleepUntil(plan.alarm + WAKE_WINDOW + 5, "wake window closed");
  await sendIx([finalizeIx(deployer.publicKey, loser.publicKey, SKR_MINT, plan.roundId)], [deployer], "finalize");

  await sleepUntil(plan.roundEnd, "round end");
  await sendIx(
    [claimIx(deployer.publicKey, winner.publicKey, SKR_MINT, plan.roundId, winner.publicKey)],
    [deployer],
    "claim winner",
  );
  await sendIx(
    [claimIx(deployer.publicKey, loser.publicKey, SKR_MINT, plan.roundId, loser.publicKey)],
    [deployer],
    "claim loser",
  );

  assert.equal(await connection.getAccountInfo(positionAddress(winner.publicKey, plan.roundId)), null);
  assert.equal(await connection.getAccountInfo(positionAddress(loser.publicKey, plan.roundId)), null);
  // Winner kept their own 10 and takes the loser's 10 from the pot.
  assert.equal(await vaultAmount(winner.publicKey), STAKE * 2n);
  assert.equal(await vaultAmount(loser.publicKey), 0n);
  console.log("  claim paid the winner 20 test SKR and returned nothing to the miss");
});

function planClaim(now: number) {
  const earliest = now + MIN_LEAD + LEAD_BUFFER;
  let roundStart = Math.floor(now / ROUND_SECONDS) * ROUND_SECONDS;
  if (earliest >= roundStart + ROUND_SECONDS) roundStart += ROUND_SECONDS;
  const alarm = earliest < roundStart + ROUND_SECONDS ? earliest : roundStart + MIN_LEAD + LEAD_BUFFER;
  const roundId = roundOf(alarm);
  const end = roundEnd(roundId);
  const settle = alarm + WAKE_WINDOW + 60;
  const claimAt = Math.max(end, settle);
  return { alarm, roundId, roundEnd: end, etaSeconds: claimAt - now + 120 };
}
