/**
 * Retired. The old script created a 9-decimal mint and committed with the
 * pre-vault account list, so it cannot succeed against this program.
 *
 * Deploy and test with the deployer wallet (not the program keypair):
 *
 *   DEPLOYER=... PROGRAM_KEYPAIR=... ./scripts/deploy-devnet.sh
 *   DEPLOYER=... MINT_KEYPAIR=... MINT_AUTHORITY=... ./scripts/setup-devnet-mint.sh
 *   DEPLOYER=... MINT_KEYPAIR=... MINT_AUTHORITY=... OPERATOR_KEYPAIR=... npm run test:devnet
 */
console.error("program/scripts/devnet-bootstrap.mjs is retired.")
console.error("Use scripts/deploy-devnet.sh, scripts/setup-devnet-mint.sh, and npm run test:devnet.")
process.exit(1)
