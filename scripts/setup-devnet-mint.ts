/**
 * Create the devnet SKR test mint (6 decimals) if it does not exist.
 * Fee payer is DEPLOYER. Mint authority is MINT_AUTHORITY.
 *
 *   DEPLOYER=... MINT_KEYPAIR=... MINT_AUTHORITY=... node scripts/setup-devnet-mint.ts
 */
import { SKR_MINT, ensureMint } from "../tests/devnet/common.ts";

await ensureMint();
console.log(`SKR mint ${SKR_MINT.toBase58()}`);
