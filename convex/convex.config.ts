import { defineApp } from "convex/server";
import { v } from "convex/values";

/**
 * CoinGecko credentials live on the deployment, never in the app binary.
 * `COINGECKO_API_TIER` is `demo` (default), `pro`, or `analyst`.
 */
const app = defineApp({
  env: {
    COINGECKO_API_KEY: v.optional(v.string()),
    COINGECKO_API_TIER: v.optional(v.string()),
  },
});

export default app;
