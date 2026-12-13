/**
 * CoinGecko request shape. Imported only by the Convex action so the app
 * bundle never contains the API host or header name. The key is not here.
 */

export type CoinGeckoTier = "demo" | "pro";

export function coinGeckoTier(raw: string | undefined): CoinGeckoTier {
  const value = raw?.trim().toLowerCase();
  if (value === "pro" || value === "analyst") return "pro";
  return "demo";
}

/**
 * Demo uses api.coingecko.com and `x-cg-demo-api-key`.
 * Pro and Analyst use pro-api.coingecko.com and `x-cg-pro-api-key`.
 * The caller attaches the key as a header. It is never placed in the URL.
 */
export function coinGeckoEndpoint(
  tier: CoinGeckoTier,
  path: string,
  params: Record<string, string>,
) {
  const origin =
    tier === "pro"
      ? "https://pro-api.coingecko.com"
      : "https://api.coingecko.com";
  const header = tier === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key";
  const url = new URL(`/api/v3/${path.replace(/^\//, "")}`, origin);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return { url: url.toString(), header };
}
