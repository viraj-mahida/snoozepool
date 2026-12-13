#!/usr/bin/env bash
# Create the 6-decimal devnet SKR mint. DEPLOYER pays the fee.
#
#   DEPLOYER=/path/to/deployer-keypair.json \
#   MINT_KEYPAIR=/path/to/skr-mint-keypair.json \
#   MINT_AUTHORITY=/path/to/mint-authority-keypair.json \
#   ./scripts/setup-devnet-mint.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${HOME}/.local/share/solana/install/active_release/bin:${PATH}"

: "${DEPLOYER:?Set DEPLOYER to the deployer keypair JSON path}"
: "${MINT_KEYPAIR:?Set MINT_KEYPAIR to the mint keypair JSON path}"
: "${MINT_AUTHORITY:?Set MINT_AUTHORITY to the mint-authority keypair JSON path}"

cd "$ROOT"
exec node scripts/setup-devnet-mint.ts
