import { v } from "convex/values";
import {
  action,
  env,
  internalMutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { marketSnapshotValidator } from "./marketValidators";
import { coinGeckoEndpoint, coinGeckoTier } from "./coingecko";
import { isLocalCurrency } from "./currencies";
import {
  COIN_IDS,
  VS_CURRENCIES,
  applyMarkets,
  forCurrency,
  isFresh,
  isUsable,
  PRICE_TTL_MS,
  parseSimplePrice,
  type MarketSnapshot,
} from "./marketBrief";

const CACHE_KEY = "market";

async function loadCache(ctx: QueryCtx): Promise<MarketSnapshot | null> {
  const row = await ctx.db
    .query("marketCache")
    .withIndex("by_key", (q) => q.eq("key", CACHE_KEY))
    .unique();
  if (!row) return null;
  return {
    fetchedAt: row.fetchedAt,
    seeker: row.seeker,
    solana: row.solana,
    bitcoin: row.bitcoin,
  };
}

/**
 * Cached quotes. With `currency`, the answer carries USD plus that one
 * allowlisted currency, so the app gets only what it shows. An unknown
 * code gets USD only. Reads the cache and never calls CoinGecko.
 */
export const latest = query({
  args: { currency: v.optional(v.string()) },
  returns: v.union(marketSnapshotValidator, v.null()),
  handler: async (ctx, args) => {
    const snapshot = await loadCache(ctx);
    if (!snapshot || args.currency === undefined) return snapshot;
    const code = args.currency.toLowerCase();
    return forCurrency(snapshot, isLocalCurrency(code) ? code : "");
  },
});

export const reserveRefresh = internalMutation({
  args: {},
  returns: v.object({
    cached: v.union(marketSnapshotValidator, v.null()),
    fetchAt: v.union(v.number(), v.null()),
  }),
  handler: async (ctx) => {
    const now = Date.now();
    const snapshot = await loadCache(ctx);
    const cached =
      snapshot && isUsable(snapshot.fetchedAt, now) ? snapshot : null;
    if (cached && isFresh(cached.fetchedAt, now))
      return { cached, fetchAt: null };
    const lease = await ctx.db
      .query("marketRefresh")
      .withIndex("by_key", (q) => q.eq("key", CACHE_KEY))
      .unique();
    if (lease && now - lease.startedAt < PRICE_TTL_MS)
      return { cached, fetchAt: null };
    if (lease) await ctx.db.patch(lease._id, { startedAt: now });
    else
      await ctx.db.insert("marketRefresh", { key: CACHE_KEY, startedAt: now });
    return { cached, fetchAt: now };
  },
});

export const writeCache = internalMutation({
  args: marketSnapshotValidator,
  returns: v.null(),
  handler: async (ctx, snapshot) => {
    const existing = await ctx.db
      .query("marketCache")
      .withIndex("by_key", (q) => q.eq("key", CACHE_KEY))
      .unique();
    if (existing && existing.fetchedAt >= snapshot.fetchedAt) return null;
    const doc = { key: CACHE_KEY, ...snapshot };
    if (existing) await ctx.db.replace(existing._id, doc);
    else await ctx.db.insert("marketCache", doc);
    return null;
  },
});

async function fetchJson(
  url: string,
  headers: Record<string, string>,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      headers,
      signal: controller.signal,
      redirect: "error",
    });
    if (!response.ok) throw new Error(`coingecko ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function loadMarket(now: number): Promise<MarketSnapshot> {
  const key = env.COINGECKO_API_KEY?.trim();
  if (!key) throw new Error("COINGECKO_API_KEY is not set");
  const tier = coinGeckoTier(env.COINGECKO_API_TIER);
  const simple = coinGeckoEndpoint(tier, "simple/price", {
    ids: COIN_IDS.join(","),
    // Every allowlisted currency in one request: the cache covers all of
    // them, so no client can make this action fetch a currency of its own.
    vs_currencies: VS_CURRENCIES,
    include_24hr_change: "true",
  });
  const markets = coinGeckoEndpoint(tier, "coins/markets", {
    vs_currency: "usd",
    ids: COIN_IDS.join(","),
    price_change_percentage: "7d",
  });
  const headersFor = (header: string): Record<string, string> => ({
    accept: "application/json",
    [header]: key,
  });
  const simpleBody = await fetchJson(simple.url, headersFor(simple.header));
  let snapshot = parseSimplePrice(simpleBody, now);
  try {
    const marketsBody = await fetchJson(
      markets.url,
      headersFor(markets.header),
    );
    snapshot = applyMarkets(snapshot, marketsBody);
  } catch (error) {
    console.error(
      "coingecko markets",
      error instanceof Error ? error.message : "failed",
    );
  }
  return snapshot;
}

/**
 * Public price read. Serves the 60s cache, otherwise fetches CoinGecko and
 * stores the result. The API key never leaves this action.
 */
export const refresh = action({
  args: {},
  returns: v.union(marketSnapshotValidator, v.null()),
  handler: async (ctx): Promise<MarketSnapshot | null> => {
    if (!env.COINGECKO_API_KEY?.trim()) return null;
    const {
      cached,
      fetchAt,
    }: { cached: MarketSnapshot | null; fetchAt: number | null } =
      await ctx.runMutation(internal.prices.reserveRefresh, {});
    if (fetchAt === null) return cached;
    try {
      const fresh = await loadMarket(fetchAt);
      await ctx.runMutation(internal.prices.writeCache, fresh);
      return fresh;
    } catch (error) {
      console.error(
        "coingecko refresh failed",
        error instanceof Error ? error.message : "unknown",
      );
      return cached && isUsable(cached.fetchedAt, Date.now()) ? cached : null;
    }
  },
});
