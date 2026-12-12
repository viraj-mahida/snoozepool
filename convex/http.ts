import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api } from "./_generated/api";
import { isLocalCurrency } from "./currencies";
import {
  forCurrency,
  isFresh,
  PRICE_MAX_AGE_MS,
  type MarketSnapshot,
} from "./marketBrief";

const http = httpRouter();

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "public, max-age=60",
};

function unavailable() {
  return new Response(JSON.stringify({ error: "prices unavailable" }), {
    status: 503,
    headers: { ...headers, "Cache-Control": "no-store" },
  });
}

/**
 * Same cached quotes as `prices.refresh`. No API key in the response.
 * `?currency=eur` adds one allowlisted local currency under `prices`.
 * Any other code is a 400 and never reaches CoinGecko.
 */
http.route({
  path: "/coingecko/prices",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const asked = new URL(request.url).searchParams.get("currency");
    const currency = asked === null ? null : asked.trim().toLowerCase();
    if (currency !== null && currency !== "usd" && !isLocalCurrency(currency)) {
      return new Response(JSON.stringify({ error: "unsupported currency" }), {
        status: 400,
        headers: { ...headers, "Cache-Control": "no-store" },
      });
    }
    try {
      // Serve the cache with a cheap query. Only a stale cache runs the
      // refresh action, and that action is rate-limited by its own lease.
      const cached: MarketSnapshot | null = await ctx.runQuery(
        api.prices.latest,
        {},
      );
      const snapshot: MarketSnapshot | null =
        cached && isFresh(cached.fetchedAt, Date.now())
          ? cached
          : await ctx.runAction(api.prices.refresh, {});
      if (!snapshot) return unavailable();
      const remaining = Math.floor(
        (snapshot.fetchedAt + PRICE_MAX_AGE_MS - Date.now()) / 1000,
      );
      if (remaining <= 0) return unavailable();
      const body = forCurrency(snapshot, currency === "usd" ? "" : currency);
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          ...headers,
          "Cache-Control": `public, max-age=${Math.min(60, remaining)}`,
        },
      });
    } catch {
      return unavailable();
    }
  }),
});

http.route({
  path: "/coingecko/prices",
  method: "OPTIONS",
  handler: httpAction(async () => {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
      },
    });
  }),
});

export default http;
