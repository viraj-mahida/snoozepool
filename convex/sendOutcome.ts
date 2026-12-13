/**
 * What we know about a transaction after trying to send it.
 * - landed: it executed without error.
 * - failed: it certainly did not take effect (rejected before it was sent,
 *   ran with an error, or its blockhash expired before it landed).
 * - unknown: the network let us down after the send, so it may have landed.
 */
export type SendOutcome =
  | { outcome: "landed"; signature: string }
  | { outcome: "failed"; signature: string | null; error: unknown }
  | { outcome: "unknown"; signature: string | null; error: unknown };

/**
 * A signature status. Only a "confirmed" or "finalized" status is final: a
 * "processed" transaction can still be dropped with its fork, and one that
 * failed while only processed can still land in another fork's slot.
 */
type Status = {
  err: unknown;
  confirmationStatus?: "processed" | "confirmed" | "finalized" | null;
} | null;

function isFinal(status: NonNullable<Status>) {
  return (
    status.confirmationStatus === "confirmed" ||
    status.confirmationStatus === "finalized"
  );
}

export type TrackedRpc = {
  /** Sends with preflight. Must throw `rejected: true` errors when the node refused it. */
  send: () => Promise<string>;
  /** Waits for confirmation. Resolves with the execution error, if any. */
  confirm: (signature: string) => Promise<{ err: unknown }>;
  /** One status lookup, including history. */
  status: (signature: string) => Promise<Status>;
  /** True when the error means the node refused the transaction outright. */
  isRejected: (error: unknown) => boolean;
  /** True when the error means the blockhash expired, so it can never land now. */
  isExpired: (error: unknown) => boolean;
};

export async function sendWithOutcome(rpc: TrackedRpc): Promise<SendOutcome> {
  let signature: string;
  try {
    signature = await rpc.send();
  } catch (error) {
    return rpc.isRejected(error)
      ? { outcome: "failed", signature: null, error }
      : { outcome: "unknown", signature: null, error };
  }
  try {
    const result = await rpc.confirm(signature);
    return result.err == null
      ? { outcome: "landed", signature }
      : { outcome: "failed", signature, error: result.err };
  } catch (error) {
    let status: Status;
    try {
      status = await rpc.status(signature);
    } catch {
      return { outcome: "unknown", signature, error };
    }
    if (status && !isFinal(status)) {
      // Seen, but only "processed": it can still be dropped or replayed.
      return { outcome: "unknown", signature, error };
    }
    if (status) {
      return status.err == null
        ? { outcome: "landed", signature }
        : { outcome: "failed", signature, error: status.err };
    }
    // Not seen anywhere. Only an expired blockhash proves it never will be.
    return rpc.isExpired(error)
      ? { outcome: "failed", signature, error }
      : { outcome: "unknown", signature, error };
  }
}

/**
 * Text for a send error, good enough for commitFailureMessage. On-chain
 * errors arrive as objects like {InstructionError:[0,{Custom:6013}]}; the
 * custom code is added in hex so program error matching still works.
 */
export function describeSendError(error: unknown): string {
  if (error instanceof Error) {
    const logs = (error as { logs?: unknown }).logs;
    return Array.isArray(logs)
      ? `${error.message} ${logs.join(" ")}`
      : error.message;
  }
  let text: string;
  try {
    text = JSON.stringify(error) ?? String(error);
  } catch {
    text = String(error);
  }
  const custom = /"Custom":(\d+)/.exec(text);
  return custom ? `${text} 0x${Number(custom[1]).toString(16)}` : text;
}
