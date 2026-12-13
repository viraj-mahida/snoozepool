import assert from "node:assert/strict";
import test from "node:test";
import {
  describeTxError,
  explorerTxUrl,
  IDLE_TX,
  readRpc,
  readSignatureStatus,
  shortSignature,
  txReducer,
  waitForSignature,
  type SignatureStatus,
  type TxEvent,
  type TxState,
} from "../app/src/solana/tx.ts";

const run = (events: TxEvent[], from: TxState = IDLE_TX) =>
  events.reduce(txReducer, from);

test("happy path: approve, confirming, confirmed with timing", () => {
  const state = run([
    { type: "start", title: "Check in", at: 1000 },
    { type: "signed", signature: "SIG", at: 4000 },
    { type: "confirmed", at: 5200 },
  ]);
  assert.equal(state.phase, "confirmed");
  assert.equal(state.signature, "SIG");
  assert.equal(state.confirmMs, 1200);
  assert.equal(state.title, "Check in");
});

test("wallet refusal fails without a signature", () => {
  const state = run([
    { type: "start", title: "Deposit", at: 0 },
    { type: "failed", error: "You declined in the wallet" },
  ]);
  assert.equal(state.phase, "failed");
  assert.equal(state.signature, null);
  assert.equal(state.error, "You declined in the wallet");
});

test('a timeout is "unknown", and a late confirmation still wins', () => {
  const pending = run([
    { type: "start", title: "Confirm", at: 0 },
    { type: "signed", signature: "S", at: 10 },
    { type: "timeout" },
  ]);
  assert.equal(pending.phase, "unknown");
  assert.equal(
    txReducer(pending, { type: "confirmed", at: 70_010 }).phase,
    "confirmed",
  );
});

test("out-of-order events are ignored and pending txs cannot be dismissed", () => {
  assert.equal(
    txReducer(IDLE_TX, { type: "signed", signature: "x", at: 1 }).phase,
    "idle",
  );
  assert.equal(
    txReducer(IDLE_TX, { type: "failed", error: "x" }).phase,
    "idle",
  );
  const approving = run([{ type: "start", title: "t", at: 0 }]);
  assert.equal(
    txReducer(approving, { type: "confirmed", at: 1 }).phase,
    "approve",
  );
  assert.equal(txReducer(approving, { type: "dismiss" }).phase, "approve");
  const confirmed = run(
    [
      { type: "signed", signature: "s", at: 1 },
      { type: "confirmed", at: 2 },
    ],
    approving,
  );
  assert.equal(
    txReducer(confirmed, { type: "failed", error: "late" }).phase,
    "confirmed",
  );
  assert.equal(txReducer(confirmed, { type: "dismiss" }), IDLE_TX);
  // A new start resets everything.
  assert.equal(
    txReducer(confirmed, { type: "start", title: "n", at: 9 }).signature,
    null,
  );
});

test("signature status mapping", () => {
  assert.equal(readSignatureStatus(null), "pending");
  assert.equal(
    readSignatureStatus({ err: null, confirmationStatus: "processed" }),
    "pending",
  );
  assert.equal(
    readSignatureStatus({ err: null, confirmationStatus: "confirmed" }),
    "confirmed",
  );
  assert.equal(
    readSignatureStatus({ err: null, confirmationStatus: "finalized" }),
    "confirmed",
  );
  assert.equal(
    readSignatureStatus({
      err: { InstructionError: [0, { Custom: 6003 }] },
      confirmationStatus: "confirmed",
    }),
    "failed",
  );
});

test("explorer links point at devnet or the local validator, never mainnet", () => {
  assert.equal(
    explorerTxUrl("abc", "devnet"),
    "https://explorer.solana.com/tx/abc?cluster=devnet",
  );
  assert.equal(
    explorerTxUrl("abc", "localnet"),
    "https://explorer.solana.com/tx/abc?cluster=custom&customUrl=http%3A%2F%2Flocalhost%3A8899",
  );
  assert.equal(shortSignature("5VERYLONGSIGNATUREabcd"), "5VERYL…abcd");
});

function fakeClock() {
  let t = 0;
  return { now: () => t, sleep: async (ms: number) => void (t += ms) };
}

test("waiting for a signature: confirms after a few polls and survives RPC errors", async () => {
  const replies: (SignatureStatus | Error)[] = [
    null,
    new Error("429"),
    { err: null, confirmationStatus: "processed" },
    { err: null, confirmationStatus: "confirmed" },
  ];
  let calls = 0;
  const result = await waitForSignature(
    async () => {
      const reply = replies[calls++];
      if (reply instanceof Error) throw reply;
      return reply ?? null;
    },
    "sig",
    { ...fakeClock(), intervalMs: 500 },
  );
  assert.deepEqual(result, { result: "confirmed" });
  assert.equal(calls, 4);
});

test("waiting for a signature: on-chain error and timeout", async () => {
  const failed = await waitForSignature(
    async () => ({ err: "boom", confirmationStatus: "confirmed" }),
    "s",
    fakeClock(),
  );
  assert.deepEqual(failed, { result: "failed", err: "boom" });
  // An error seen only as "processed" may still be dropped with its fork:
  // it is not a final failure, so the wait ends unknown, not failed.
  const processed = await waitForSignature(
    async () => ({ err: "boom", confirmationStatus: "processed" }),
    "s",
    fakeClock(),
  );
  assert.deepEqual(processed, { result: "unknown" });
  let calls = 0;
  const slow = await waitForSignature(
    async () => {
      calls += 1;
      return null;
    },
    "s",
    { ...fakeClock(), timeoutMs: 5_000, intervalMs: 1_000 },
  );
  assert.deepEqual(slow, { result: "unknown" });
  assert.ok(calls >= 5 && calls <= 6);
});

test("on-chain errors become text the error explainer understands", () => {
  assert.equal(
    describeTxError({ InstructionError: [0, { Custom: 6005 }] }),
    "custom program error: 0x1775",
  );
  assert.equal(
    describeTxError({ InstructionError: [1, { Custom: 6005n }] }),
    "custom program error: 0x1775",
  );
  assert.equal(
    describeTxError("AccountInUse"),
    'Transaction failed: "AccountInUse"',
  );
});

test("a late result for an older send can't overwrite a newer one", () => {
  let s = txReducer(IDLE_TX, { type: "start", title: "Old", at: 0 });
  s = txReducer(s, { type: "signed", signature: "AAA", at: 1 });
  s = txReducer(s, { type: "timeout" });
  assert.equal(s.phase, "unknown");
  s = txReducer(s, { type: "dismiss" });
  s = txReducer(s, { type: "start", title: "New", at: 10 });
  s = txReducer(s, { type: "signed", signature: "BBB", at: 11 });
  assert.equal(
    txReducer(s, { type: "confirmed", at: 12, signature: "AAA" }).phase,
    "confirming",
  );
  assert.equal(
    txReducer(s, { type: "failed", error: "x", signature: "AAA" }).phase,
    "confirming",
  );
  assert.equal(
    txReducer(s, { type: "confirmed", at: 12, signature: "BBB" }).phase,
    "confirmed",
  );
});

test("stalled Solana reads abort, and a subsequent read gets a fresh signal", async () => {
  await assert.rejects(readRpc({
    send: ({ abortSignal }) => new Promise((_, reject) => {
      abortSignal.addEventListener("abort", () => reject(new Error("aborted")));
    }),
  }, 5), /timed out/);
  assert.equal(await readRpc({ send: async ({ abortSignal }) => !abortSignal.aborted }), true);
});
