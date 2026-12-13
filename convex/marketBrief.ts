/**
 * Pure CoinGecko quote parsing and copy. No network and no API key.
 * The key stays in the Convex action (`prices.ts`).
 */

import {
  LOCAL_CURRENCIES,
  currencyPrefix,
  isLocalCurrency,
  type LocalCurrency,
} from "./currencies.ts";

/** Whole SKR locked per challenge. Must match `STAKE` in rules.ts. */
export const STAKE_SKR = 10;

export const PRICE_TTL_MS = 60_000;
/** Hide quotes older than this. A failed refresh must not show a stale price as live. */
export const PRICE_MAX_AGE_MS = 15 * 60_000;

export const COIN_IDS = ["seeker", "solana", "bitcoin"] as const;
export type CoinId = (typeof COIN_IDS)[number];

export const COIN_LABEL: Record<CoinId, string> = {
  seeker: "SKR",
  solana: "SOL",
  bitcoin: "BTC",
};

export const COINGECKO_ATTRIBUTION = "Data provided by CoinGecko";
export const COINGECKO_POWERED = "Powered by CoinGecko API";
export const COINGECKO_URL =
  "https://www.coingecko.com/en/api?utm_source=snoozepool&utm_medium=referral";

export type CoinQuote = {
  usd: number;
  /** Kept for app builds that read INR directly. Also in `prices`. */
  inr: number;
  /** Price per allowlisted local currency (lowercase code). Missing on old cache rows. */
  prices?: Record<string, number>;
  /** Percent, from simple/price `usd_24h_change`. */
  change24h: number | null;
  /** Percent, from coins/markets `price_change_percentage_7d_in_currency`. */
  change7d: number | null;
};

export type MarketSnapshot = {
  fetchedAt: number;
  seeker: CoinQuote;
  solana: CoinQuote;
  bitcoin: CoinQuote;
};

export function isFresh(
  fetchedAt: number,
  now: number,
  ttl = PRICE_TTL_MS,
): boolean {
  return now >= fetchedAt && now - fetchedAt < ttl;
}

export function isUsable(fetchedAt: number, now: number): boolean {
  return now >= fetchedAt && now - fetchedAt < PRICE_MAX_AGE_MS;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function quoteFromRow(row: unknown, id: CoinId): CoinQuote {
  if (row === null || typeof row !== "object") {
    throw new Error(`coingecko missing ${id}`);
  }
  const quote = row as Record<string, unknown>;
  const usd = finiteNumber(quote.usd);
  const inr = finiteNumber(quote.inr);
  if (usd === null || usd < 0 || inr === null || inr < 0) {
    throw new Error(`coingecko bad ${id}`);
  }
  const prices: Record<string, number> = {};
  for (const code of LOCAL_CURRENCIES) {
    const price = finiteNumber(quote[code]);
    if (price !== null && price >= 0) prices[code] = price;
  }
  return {
    usd,
    inr,
    prices,
    change24h: finiteNumber(quote.usd_24h_change),
    change7d: null,
  };
}

/** Every vs_currency the server asks for, in one fixed request. */
export const VS_CURRENCIES = ["usd", ...LOCAL_CURRENCIES].join(",");

/** `/simple/price?vs_currencies=usd,<LOCAL_CURRENCIES>&include_24hr_change=true` */
export function parseSimplePrice(body: unknown, fetchedAt: number): MarketSnapshot {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("coingecko price payload");
  }
  const record = body as Record<string, unknown>;
  return {
    fetchedAt,
    seeker: quoteFromRow(record.seeker, "seeker"),
    solana: quoteFromRow(record.solana, "solana"),
    bitcoin: quoteFromRow(record.bitcoin, "bitcoin"),
  };
}

/** Fills 7d change from `/coins/markets`. A bad payload leaves 7d empty. */
export function applyMarkets(snapshot: MarketSnapshot, body: unknown): MarketSnapshot {
  if (!Array.isArray(body)) return snapshot;
  const next: MarketSnapshot = {
    fetchedAt: snapshot.fetchedAt,
    seeker: { ...snapshot.seeker },
    solana: { ...snapshot.solana },
    bitcoin: { ...snapshot.bitcoin },
  };
  for (const row of body) {
    if (row === null || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const id = item.id;
    if (id !== "seeker" && id !== "solana" && id !== "bitcoin") continue;
    next[id] = {
      ...next[id],
      change7d: finiteNumber(item.price_change_percentage_7d_in_currency),
    };
  }
  return next;
}

function fractionDigits(amount: number): number {
  const abs = Math.abs(amount);
  if (abs >= 1000) return 0;
  if (abs >= 1) return 2;
  if (abs >= 0.01) return 4;
  return 6;
}

/** `currency` is a code such as `USD`, `inr` or `eur`. */
export function formatFiat(amount: number, currency: string): string {
  const symbol = currencyPrefix(currency);
  if (!Number.isFinite(amount)) return `${symbol}—`;
  const digits = fractionDigits(amount);
  const abs = Math.abs(amount);
  const rounded = Number(abs.toFixed(digits));
  const formatted = abs.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : Math.min(2, digits),
    maximumFractionDigits: digits,
  });
  return `${amount < 0 ? "-" : ""}${symbol}${formatted}`;
}

/** Price of one coin in a local currency, or null when the quote lacks it. */
export function localPrice(
  quote: CoinQuote,
  currency: LocalCurrency | null,
): number | null {
  if (currency === null) return null;
  const price = quote.prices?.[currency] ?? (currency === "inr" ? quote.inr : undefined);
  return typeof price === "number" && Number.isFinite(price) ? price : null;
}

/** `amount` coins valued in the local currency, formatted, or null for USD only. */
export function formatLocal(
  quote: CoinQuote,
  amount: number,
  currency: LocalCurrency | null,
): string | null {
  const price = localPrice(quote, currency);
  return price === null || currency === null
    ? null
    : formatFiat(skrNotional(price, amount), currency);
}

/**
 * The snapshot a client asked for: USD (and the legacy INR field) plus at
 * most one allowlisted local currency. Anything else is dropped.
 */
export function forCurrency(
  snapshot: MarketSnapshot,
  currency: string | null,
): MarketSnapshot {
  const pick = (quote: CoinQuote): CoinQuote => {
    const { prices, ...rest } = quote;
    if (currency === null) return rest;
    const local = isLocalCurrency(currency) ? prices?.[currency] : undefined;
    return { ...rest, prices: local === undefined ? {} : { [currency]: local } };
  };
  return {
    fetchedAt: snapshot.fetchedAt,
    seeker: pick(snapshot.seeker),
    solana: pick(snapshot.solana),
    bitcoin: pick(snapshot.bitcoin),
  };
}

export function formatChange(pct: number | null): string | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) return "0.0%";
  const sign = rounded > 0 ? "+" : "";
  return `${sign}${rounded.toFixed(1)}%`;
}

export function skrNotional(price: number, skr: number): number {
  return price * skr;
}

export function roundPoolSkr(
  round: { lockedCount: number; awakeCount: number; missedCount: number } | null,
): number | null {
  if (!round) return null;
  // The program only decrements locked_count on cancellation. Awake and
  // missed are subsets of it, even after a position has been claimed.
  return round.lockedCount * STAKE_SKR;
}

/** Approximate the split in SKR, before base-unit rounding and final-claim dust. */
export function estimatedShare(round: { awakeCount: number; missedCount: number } | null) {
  if (!round || round.awakeCount <= 0) return null;
  return (round.missedCount * STAKE_SKR) / round.awakeCount;
}

export function awakeBrief(
  snapshot: MarketSnapshot,
  extraSkr: number | null,
  currency: LocalCurrency | null,
): { title: string; detail: string } {
  const skr = snapshot.seeker;
  const usd = formatFiat(skrNotional(skr.usd, STAKE_SKR), "USD");
  const local = formatLocal(skr, STAKE_SKR, currency);
  const about = local ? `About ${local}. ` : "";
  const title = `Your ${STAKE_SKR} SKR is about ${usd}`;
  if (extraSkr === null) {
    return {
      title,
      detail: `${about}You keep the stake. Any extra pays after the round ends and all alarms settle.`,
    };
  }
  if (extraSkr <= 0) {
    return {
      title,
      detail: `${about}You keep the stake. No missed stakes in this round yet.`,
    };
  }
  const extraUsd = formatFiat(skrNotional(skr.usd, extraSkr), "USD");
  const extraLocal = formatLocal(skr, extraSkr, currency);
  const extra = extraLocal ? `${extraUsd} (${extraLocal})` : extraUsd;
  return {
    title,
    detail: `${about}Plus about ${extra} from missed alarms if the round settled now.`,
  };
}

export function missBrief(
  snapshot: MarketSnapshot,
  currency: LocalCurrency | null,
): { title: string; detail: string } {
  const usd = formatFiat(skrNotional(snapshot.seeker.usd, STAKE_SKR), "USD");
  const local = formatLocal(snapshot.seeker, STAKE_SKR, currency);
  return {
    title: `Stake value · ${usd}`,
    detail: local
      ? `${STAKE_SKR} SKR is about ${local}. Refunded if nobody wakes.`
      : `Your ${STAKE_SKR} SKR is refunded if nobody wakes.`,
  };
}

export function morningPushBody(snapshot: MarketSnapshot): string {
  const change = formatChange(snapshot.seeker.change24h);
  const move = change ? ` (${change} 24h)` : "";
  const price = formatFiat(snapshot.seeker.usd, "USD");
  const stake = formatFiat(skrNotional(snapshot.seeker.usd, STAKE_SKR), "USD");
  return `Time to wake up. SKR ${price}${move}. Your ${STAKE_SKR} SKR is about ${stake} at market prices (test tokens). ${COINGECKO_ATTRIBUTION}.`;
}

export function missedPushBody(base: string, snapshot: MarketSnapshot): string {
  const lost = formatFiat(skrNotional(snapshot.seeker.usd, STAKE_SKR), "USD");
  return `${base} Stake ≈ ${lost}. Refunded if nobody wakes. ${COINGECKO_ATTRIBUTION}.`;
}

export type VaultLine = { label: string; value: string };

export function vaultLines(
  snapshot: MarketSnapshot,
  input: { vaultSkr: number | null; lockedSkr: number | null; poolSkr: number | null },
  currency: LocalCurrency | null,
): VaultLine[] {
  const skr = snapshot.seeker;
  const value = (amount: number) => {
    const usd = formatFiat(skrNotional(skr.usd, amount), "USD");
    const local = formatLocal(skr, amount, currency);
    return local ? `${amount} SKR · ${usd} · ${local}` : `${amount} SKR · ${usd}`;
  };
  const lines: VaultLine[] = [];
  if (input.vaultSkr != null) {
    lines.push({ label: "In your vault", value: value(input.vaultSkr) });
  }
  const locked = input.lockedSkr ?? 0;
  if (locked > 0) {
    lines.push({ label: "On the line", value: value(locked) });
  } else {
    lines.push({ label: "Each challenge", value: value(STAKE_SKR) });
  }
  if (input.poolSkr != null) {
    lines.push({ label: "This round", value: value(input.poolSkr) });
  }
  return lines;
}
