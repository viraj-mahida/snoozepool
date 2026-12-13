/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as chain from "../chain.js";
import type * as chainScan from "../chainScan.js";
import type * as crons from "../crons.js";
import type * as device from "../device.js";
import type * as engine from "../engine.js";
import type * as faucet from "../faucet.js";
import type * as live from "../live.js";
import type * as marketValidators from "../marketValidators.js";
import type * as pool from "../pool.js";
import type * as prices from "../prices.js";
import type * as push from "../push.js";
import type * as rules from "../rules.js";
import type * as session from "../session.js";
import type * as siws from "../siws.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  chain: typeof chain;
  chainScan: typeof chainScan;
  crons: typeof crons;
  device: typeof device;
  engine: typeof engine;
  faucet: typeof faucet;
  live: typeof live;
  marketValidators: typeof marketValidators;
  pool: typeof pool;
  prices: typeof prices;
  push: typeof push;
  rules: typeof rules;
  session: typeof session;
  siws: typeof siws;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
