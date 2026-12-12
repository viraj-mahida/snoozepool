"use node";

import "./solanaWarn";
import { ConvexError, v } from "convex/values";
import {
  Connection,
  Keypair,
  PublicKey,
  SendTransactionError,
  Transaction,
  TransactionExpiredBlockheightExceededError,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { getMint } from "@solana/spl-token";
import { internalAction, action } from "./_generated/server";
import { api, internal } from "./_generated/api";
import {
  claimableRounds,
  missedPositions,
  POSITION_SIZE,
  STATUS_OFFSET,
  type RoundTally,
} from "./chainScan";
import {
  PROGRAM_ID,
  STATUS_AWAKE,
  STATUS_MISSED,
  TOKEN_AMOUNT_OFFSET,
  VAULT_LOCKED_OFFSET,
  cancelIx as cancelInstruction,
  claimIx as claimInstruction,
  commitIx as commitInstruction,
  delegateAddress,
  finalizeIx as finalizeInstruction,
  faucetTransferIx,
  positionAddress,
  readI64,
  readU64,
  ALARM_TS_OFFSET,
  decodeRound,
  decodePosition,
  roundAddress,
  userVaultAddress,
  vaultTokenAddress,
} from "./ix";
import {
  commitFailureMessage,
  ROUND_SECONDS,
  STAKE,
  stillInFlight,
} from "./rules";
import { isUsable, missedPushBody, type MarketSnapshot } from "./marketBrief";
import {
  describeSendError,
  sendWithOutcome,
  type SendOutcome,
} from "./sendOutcome";

const RPC_URL = "https://api.devnet.solana.com";
const MAX_FINALIZE_PER_RUN = 10;
const MAX_COMMIT_PER_RUN = 8;
const MAX_CLAIM_PER_RUN = 10;
const DEVNET_MINT = new PublicKey(
  "9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd",
);

function connection() {
  return new Connection(process.env.SOLANA_RPC_URL ?? RPC_URL, "confirmed");
}

function crankKeypair() {
  const raw = process.env.CRANK_KEYPAIR;
  if (!raw)
    throw new ConvexError("CRANK_KEYPAIR is not set on the Convex deployment");
  const parsed: unknown = JSON.parse(raw);
  if (
    !Array.isArray(parsed) ||
    parsed.some((byte) => typeof byte !== "number")
  ) {
    throw new ConvexError("CRANK_KEYPAIR must be a JSON array of bytes");
  }
  const crank = Keypair.fromSecretKey(Uint8Array.from(parsed));
  if (
    crank.publicKey.toBase58() !==
    "H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk"
  )
    throw new ConvexError("Scheduler wallet does not match the program.");
  return crank;
}

function skrMint() {
  const raw = process.env.SKR_MINT;
  if (!raw)
    throw new ConvexError("SKR_MINT is not set on the Convex deployment");
  const mint = new PublicKey(raw);
  if (!mint.equals(DEVNET_MINT))
    throw new ConvexError("Test SKR mint does not match the program.");
  return mint;
}

/** Delegate layout: 8 disc + owner(32) + enabled(1) + bump(1). */
function delegateEnabled(data: Uint8Array | null | undefined) {
  return !!data && data.length >= 42 && data[40] === 1;
}

async function send(
  rpc: Connection,
  payer: Keypair,
  ix: TransactionInstruction,
) {
  const tx = new Transaction().add(ix);
  return sendAndConfirmTransaction(rpc, tx, [payer]);
}

/**
 * Send one instruction and say whether it landed, failed, or is unknown.
 * Unlike sendAndConfirmTransaction, a timeout or a dropped connection after
 * the send is reported as "unknown" instead of looking like a failure.
 */
async function sendTracked(
  rpc: Connection,
  payer: Keypair,
  ix: TransactionInstruction,
): Promise<SendOutcome & { lastValidBlockHeight: number | null }> {
  let tx: Transaction;
  let blockhash: string;
  let lastValidBlockHeight: number;
  try {
    ({ blockhash, lastValidBlockHeight } =
      await rpc.getLatestBlockhash("confirmed"));
    tx = new Transaction({
      feePayer: payer.publicKey,
      blockhash,
      lastValidBlockHeight,
    }).add(ix);
    tx.sign(payer);
  } catch (error) {
    // Nothing was sent yet.
    return {
      outcome: "failed",
      signature: null,
      error,
      lastValidBlockHeight: null,
    };
  }
  const outcome = await sendWithOutcome({
    send: () => rpc.sendRawTransaction(tx.serialize()),
    confirm: async (signature) =>
      (
        await rpc.confirmTransaction(
          { signature, blockhash, lastValidBlockHeight },
          "confirmed",
        )
      ).value,
    status: async (signature) =>
      (
        await rpc.getSignatureStatus(signature, {
          searchTransactionHistory: true,
        })
      ).value,
    isRejected: (error) => error instanceof SendTransactionError,
    isExpired: (error) =>
      error instanceof TransactionExpiredBlockheightExceededError,
  });
  // Past this block height the transaction can no longer land.
  return { ...outcome, lastValidBlockHeight };
}

const commitResult = v.object({
  outcome: v.union(
    v.literal("landed"),
    v.literal("failed"),
    v.literal("unknown"),
  ),
  signature: v.union(v.string(), v.null()),
  error: v.union(v.string(), v.null()),
  lastValidBlockHeight: v.union(v.number(), v.null()),
});

export const cancelFor = internalAction({
  args: {
    owner: v.string(),
    alarmTs: v.number(),
    /** The row to mark for a recheck if the result is unknown. */
    alarmId: v.optional(v.id("liveAlarms")),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { owner, alarmTs, alarmId }) => {
    const rpc = connection();
    const wallet = new PublicKey(owner);
    const roundId = Math.floor(alarmTs / ROUND_SECONDS);
    const address = positionAddress(wallet, roundId);
    const info = await rpc.getAccountInfo(address);
    if (!info || info.data.length === 0) return null;
    const position = decodePosition(info.data);
    if (
      !info.owner.equals(PROGRAM_ID) ||
      !position ||
      !position.owner.equals(wallet) ||
      position.roundId !== roundId
    )
      throw new ConvexError("Could not verify your booking. Try again.");
    // A different alarm in the same round must never be cancelled.
    if (position.alarmTs !== alarmTs) return null;
    const payer = crankKeypair();
    const sent = await sendTracked(
      rpc,
      payer,
      cancelInstruction(
        payer.publicKey,
        wallet,
        skrMint(),
        roundId,
        position.payer,
      ),
    );
    if (sent.outcome === "landed") return sent.signature;
    // The cancel may still have landed (for example a timeout after the
    // send). The account is the truth: if it is gone, the booking is gone.
    try {
      if (!(await rpc.getAccountInfo(address, "confirmed"))) return null;
    } catch {
      // Fall through to the error below. A retry reads the chain again.
    }
    if (sent.outcome === "unknown") {
      // The cancel may still land after this answer. Until it is rechecked,
      // the row is treated as unsure: not rebooked, and a later edit cancels
      // again. reconcileBookings settles it once it can no longer land.
      if (alarmId)
        await ctx.runMutation(internal.live.markUncertain, {
          alarmId,
          checkTs: alarmTs,
          kind: "cancel",
          lastValidBlockHeight: sent.lastValidBlockHeight,
        });
      throw new ConvexError(
        "Couldn't confirm the cancel on Solana yet. Your alarm wasn't changed. Try again in a few minutes.",
      );
    }
    throw new ConvexError(
      "Could not cancel on Solana. The alarm is still scheduled. Check automatic locks and retry.",
    );
  },
});

export const commitFor = internalAction({
  args: { owner: v.string(), alarmTs: v.number(), roundId: v.number() },
  returns: commitResult,
  handler: async (_ctx, { owner, alarmTs, roundId }) => {
    const rpc = connection();
    const payer = crankKeypair();
    const mint = skrMint();
    const wallet = new PublicKey(owner);
    const sent = await sendTracked(
      rpc,
      payer,
      commitInstruction(payer.publicKey, wallet, mint, alarmTs, roundId),
    );
    const lastValidBlockHeight = sent.lastValidBlockHeight;
    if (sent.outcome === "landed")
      return {
        outcome: "landed" as const,
        signature: sent.signature,
        error: null,
        lastValidBlockHeight,
      };
    const error = describeSendError(sent.error);
    console.error("commit", sent.outcome, owner, roundId, error);
    return {
      outcome: sent.outcome,
      signature: sent.signature,
      error,
      lastValidBlockHeight,
    };
  },
});

export const claimFor = internalAction({
  args: { owner: v.string(), roundId: v.number() },
  returns: v.union(v.string(), v.null()),
  handler: async (_ctx, { owner, roundId }) => {
    const rpc = connection();
    const payer = crankKeypair();
    const mint = skrMint();
    const wallet = new PublicKey(owner);
    const position = await rpc.getAccountInfo(positionAddress(wallet, roundId));
    if (!position) return null;
    const rentReceiver = new PublicKey(position.data.slice(58, 90));
    try {
      return await send(
        rpc,
        payer,
        claimInstruction(payer.publicKey, wallet, mint, roundId, rentReceiver),
      );
    } catch (error) {
      console.error(
        "claim failed",
        owner,
        roundId,
        error instanceof Error ? error.message : error,
      );
      return null;
    }
  },
});

export const finalizeMissed = internalAction({
  args: {},
  returns: v.object({
    finalized: v.number(),
    signatures: v.array(v.string()),
  }),
  handler: async (ctx) => {
    const rpc = connection();
    const payer = crankKeypair();
    const mint = skrMint();
    // base58 "1" = 0x00 (committed), "4" = 0x03 (checked in, follow-up pending).
    const scans = await Promise.all(
      ["1", "4"].map((bytes) =>
        rpc.getProgramAccounts(PROGRAM_ID, {
          filters: [
            { dataSize: POSITION_SIZE },
            { memcmp: { offset: STATUS_OFFSET, bytes } },
          ],
        }),
      ),
    );
    const accounts = scans.flat();
    const now = Math.floor(Date.now() / 1000);
    const due = missedPositions(
      accounts.map((account) => new Uint8Array(account.account.data)),
      now,
    ).slice(0, MAX_FINALIZE_PER_RUN);

    const signatures: string[] = [];
    let priced: MarketSnapshot | null = null;
    if (due.length > 0) {
      try {
        const snapshot: MarketSnapshot | null = await ctx.runAction(
          api.prices.refresh,
          {},
        );
        priced =
          snapshot && isUsable(snapshot.fetchedAt, Date.now())
            ? snapshot
            : null;
      } catch {
        priced = null;
      }
    }
    for (const position of due) {
      const wallet = new PublicKey(position.owner);
      try {
        const signature = await send(
          rpc,
          payer,
          finalizeInstruction(payer.publicKey, wallet, mint, position.roundId),
        );
        signatures.push(signature);
        const base =
          position.status === 3
            ? "Your wake-up wasn’t confirmed in time. Open SnoozePool for the result."
            : "The 10-minute window closed. Open SnoozePool for the result.";
        await ctx.runAction(internal.push.sendToOwner, {
          owner: wallet.toBase58(),
          title: "You missed it",
          body: priced ? missedPushBody(base, priced) : base,
          url: `/result?status=missed&round=${position.roundId}`,
        });
      } catch (error) {
        console.error(
          "finalize failed",
          wallet.toBase58(),
          position.roundId,
          error instanceof Error ? error.message : error,
        );
      }
    }
    if (due.length === MAX_FINALIZE_PER_RUN && signatures.length > 0) {
      await ctx.scheduler.runAfter(0, internal.chain.finalizeMissed, {});
    }
    return { finalized: signatures.length, signatures };
  },
});

export const commitDueRepeats = internalAction({
  args: {},
  returns: v.object({ committed: v.number() }),
  handler: async (ctx) => {
    const due = await ctx.runQuery(internal.live.dueAlarms, {
      now: Math.floor(Date.now() / 1000),
    });
    const rpc = connection();
    const mint = skrMint();
    const mintInfo = await getMint(rpc, mint);
    const stake = BigInt(STAKE) * 10n ** BigInt(mintInfo.decimals);
    const claimedDeviceRound = new Map<string, string>();
    let committed = 0;
    for (const alarm of due.slice(0, MAX_COMMIT_PER_RUN)) {
      if (alarm.deviceId) {
        const key = `${alarm.deviceId}:${Math.floor(alarm.nextTs / ROUND_SECONDS)}`;
        const first = claimedDeviceRound.get(key);
        if (first && first !== alarm.owner) {
          await ctx.runMutation(internal.live.markCommit, {
            alarmId: alarm._id,
            nextTs: alarm.nextTs,
            error: "This phone already has a pool alarm this round",
          });
          continue;
        }
        claimedDeviceRound.set(key, alarm.owner);
      }
      const owner = new PublicKey(alarm.owner);
      const round = Math.floor(alarm.nextTs / ROUND_SECONDS);
      const position = await rpc.getAccountInfo(positionAddress(owner, round));
      if (position?.data.length) {
        // One position per wallet per round: it only counts as this alarm's
        // booking if it is for this exact ring time.
        const bookedTs = readI64(
          new Uint8Array(position.data),
          ALARM_TS_OFFSET,
        );
        await ctx.runMutation(internal.live.markCommit, {
          alarmId: alarm._id,
          nextTs: alarm.nextTs,
          error:
            bookedTs === alarm.nextTs
              ? null
              : "this round is taken by an earlier challenge",
        });
        continue;
      }
      const delegate = await rpc.getAccountInfo(delegateAddress(owner));
      if (!delegateEnabled(delegate?.data)) {
        await ctx.runMutation(internal.live.markCommit, {
          alarmId: alarm._id,
          nextTs: alarm.nextTs,
          error: "Allow scheduled locks in the vault",
        });
        continue;
      }
      const vault = await rpc.getAccountInfo(userVaultAddress(owner));
      const token = await rpc.getAccountInfo(vaultTokenAddress(owner, mint));
      if (
        !vault?.owner.equals(PROGRAM_ID) ||
        vault.data.length !== 49 ||
        !token ||
        token.data.length < 72
      ) {
        await ctx.runMutation(internal.live.markCommit, {
          alarmId: alarm._id,
          nextTs: alarm.nextTs,
          error: "Open a vault on the Challenge tab",
        });
        continue;
      }
      const locked = readU64(new Uint8Array(vault.data), VAULT_LOCKED_OFFSET);
      const balance = readU64(new Uint8Array(token.data), TOKEN_AMOUNT_OFFSET);
      if (balance - locked < stake) {
        await ctx.runMutation(internal.live.markCommit, {
          alarmId: alarm._id,
          nextTs: alarm.nextTs,
          error: "Not enough SKR",
        });
        continue;
      }
      // The scan may be stale by the time these RPC reads finish.
      if (
        !(await ctx.runMutation(internal.live.reserveCommit, {
          alarmId: alarm._id,
          nextTs: alarm.nextTs,
        }))
      )
        continue;
      let result: {
        outcome: string;
        error: string | null;
        lastValidBlockHeight?: number | null;
      };
      try {
        result = await ctx.runAction(internal.chain.commitFor, {
          owner: alarm.owner,
          alarmTs: alarm.nextTs,
          roundId: round,
        });
      } catch (error) {
        // commitFor reports its own send results. An exception here means
        // it was cut off, possibly after sending, so the result is unknown
        // and the chain is read once nothing it sent can land.
        result = {
          outcome: "unknown",
          error: describeSendError(error),
          lastValidBlockHeight: null,
        };
      }
      if (result.outcome === "landed") committed += 1;
      await ctx.runMutation(internal.live.markCommit, {
        alarmId: alarm._id,
        nextTs: alarm.nextTs,
        error:
          result.outcome === "landed"
            ? null
            : commitFailureMessage(new Error(result.error ?? "")),
        // An unknown result is settled later by reconcileBookings.
        uncertain: result.outcome === "unknown",
        lastValidBlockHeight: result.lastValidBlockHeight ?? undefined,
      });
    }
    return { committed };
  },
});

export const claimSettled = internalAction({
  args: {},
  returns: v.object({ claimed: v.number() }),
  handler: async (ctx) => {
    const rpc = connection();
    const payer = crankKeypair();
    const mint = skrMint();
    const now = Math.floor(Date.now() / 1000);
    const settled: Array<{
      owner: PublicKey;
      roundId: number;
      rent: PublicKey;
    }> = [];
    for (const status of [STATUS_AWAKE, STATUS_MISSED]) {
      const accounts = await rpc.getProgramAccounts(PROGRAM_ID, {
        filters: [
          { dataSize: POSITION_SIZE },
          {
            memcmp: {
              offset: STATUS_OFFSET,
              bytes: status === STATUS_AWAKE ? "2" : "3",
            },
          },
        ],
      });
      for (const account of accounts) {
        const data = new Uint8Array(account.account.data);
        const view = new DataView(
          data.buffer,
          data.byteOffset,
          data.byteLength,
        );
        const roundId = Number(view.getBigUint64(8, true));
        if (now < (roundId + 1) * ROUND_SECONDS) continue;
        settled.push({
          owner: new PublicKey(data.slice(26, 58)),
          roundId,
          rent: new PublicKey(data.slice(58, 90)),
        });
      }
    }
    // Skip rounds that still have an open position (NotFinal): retrying them
    // would loop and keep later, claimable rounds out of the batch.
    const roundIds = [...new Set(settled.map((item) => item.roundId))];
    const tallies = new Map<number, RoundTally | null>();
    for (let offset = 0; offset < roundIds.length; offset += 100) {
      const ids = roundIds.slice(offset, offset + 100);
      const infos = await rpc.getMultipleAccountsInfo(ids.map(roundAddress));
      ids.forEach((id, i) => {
        const info = infos[i];
        tallies.set(id, info ? decodeRound(info.data) : null);
      });
    }
    const ready = claimableRounds(roundIds, tallies, now, ROUND_SECONDS);
    const claimable = settled.filter((item) => ready.has(item.roundId));
    let claimed = 0;
    const batch = claimable.slice(0, MAX_CLAIM_PER_RUN);
    for (const item of batch) {
      try {
        await send(
          rpc,
          payer,
          claimInstruction(
            payer.publicKey,
            item.owner,
            mint,
            item.roundId,
            item.rent,
          ),
        );
        claimed += 1;
        await ctx.runAction(internal.push.sendToOwner, {
          owner: item.owner.toBase58(),
          title: "Round settled",
          body: "Your challenge has settled on Solana. Check your vault balance.",
          url: "/pool",
        });
      } catch (error) {
        console.error(
          "claimSettled failed",
          item.owner.toBase58(),
          item.roundId,
          error instanceof Error ? error.message : error,
        );
      }
    }
    // Only chain another run when this one made progress; failures wait
    // for the next cron tick instead of spinning.
    if (claimable.length > MAX_CLAIM_PER_RUN && claimed > 0) {
      await ctx.scheduler.runAfter(0, internal.chain.claimSettled, {});
    }
    return { claimed };
  },
});

export const rollElapsed = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await ctx.runQuery(internal.live.elapsedAlarms, {
      now: Math.floor(Date.now() / 1000),
    });
    for (const row of rows) {
      await ctx.runMutation(internal.live.rollAlarm, { alarmId: row._id });
    }
    return null;
  },
});

/**
 * Settle bookings whose send result was unknown by reading the position
 * account. Runs every couple of minutes; each row is checked once its
 * transaction can no longer land.
 */
export const reconcileBookings = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await ctx.runQuery(internal.live.uncertainBookings, {
      now: Math.floor(Date.now() / 1000),
    });
    if (rows.length === 0) return null;
    let infos: Awaited<ReturnType<Connection["getMultipleAccountsInfo"]>>;
    let height: number;
    try {
      // Read the height first: a transaction that could still land at this
      // height is only settled on a later run.
      height = await connection().getBlockHeight("confirmed");
      infos = await connection().getMultipleAccountsInfo(
        rows.map((row) =>
          positionAddress(
            new PublicKey(row.owner),
            Math.floor(row.checkTs / ROUND_SECONDS),
          ),
        ),
        "confirmed",
      );
    } catch (error) {
      console.error(
        "reconcile read failed",
        error instanceof Error ? error.message : error,
      );
      for (const row of rows)
        await ctx.runMutation(internal.live.settleCheck, {
          alarmId: row._id,
          checkTs: row.checkTs,
          checkRev: row.checkRev,
          landed: null,
        });
      return null;
    }
    for (const [i, row] of rows.entries()) {
      const info = infos[i];
      const booked =
        !!info &&
        info.data.length > 0 &&
        info.owner.equals(PROGRAM_ID) &&
        readI64(new Uint8Array(info.data), ALARM_TS_OFFSET) === row.checkTs;
      await ctx.runMutation(internal.live.settleCheck, {
        alarmId: row._id,
        checkTs: row.checkTs,
        checkRev: row.checkRev,
        landed: stillInFlight(row.checkHeight, height) ? null : booked,
      });
    }
    return null;
  },
});

export const drip = action({
  args: { session: v.string() },
  returns: v.object({ signature: v.string() }),
  handler: async (ctx, { session }) => {
    const ownerStr: string = await ctx.runQuery(internal.session.lookup, {
      session,
    });
    const owner = new PublicKey(ownerStr);
    await ctx.runMutation(internal.faucet.reserveDrip, {
      wallet: owner.toBase58(),
    });
    const release = () =>
      ctx.runMutation(internal.faucet.releaseDrip, {
        wallet: owner.toBase58(),
      });
    let sent: SendOutcome;
    try {
      const rpc = connection();
      const payer = crankKeypair();
      const mint = skrMint();
      const vault = userVaultAddress(owner);
      const vaultInfo = await rpc.getAccountInfo(vault);
      if (!vaultInfo?.owner.equals(PROGRAM_ID) || vaultInfo.data.length !== 49)
        throw new ConvexError("Open the vault first");
      // The operator has a finite inventory. Never give the public faucet
      // the mint authority or let it dispense the crank's SOL.
      sent = await sendTracked(
        rpc,
        payer,
        faucetTransferIx(payer.publicKey, owner, mint),
      );
    } catch (error) {
      // Nothing was sent, so the claim can be tried again.
      await release();
      if (error instanceof ConvexError) throw error;
      throw new ConvexError("Test SKR could not be sent. Try again.");
    }
    if (sent.outcome === "landed") return { signature: sent.signature };
    if (sent.outcome === "failed") {
      await release();
      throw new ConvexError("Test SKR could not be sent. Try again.");
    }
    // The transfer may have landed. Keep the cooldown so a retry can't pay twice.
    throw new ConvexError(
      "Test SKR delivery could not be confirmed. Check your vault in a minute; you can claim again in an hour.",
    );
  },
});
