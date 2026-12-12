#!/usr/bin/env bash
# Deploy the SnoozePool program to devnet.
# The fee payer and upgrade authority are DEPLOYER, never the program keypair.
#
#   DEPLOYER=/path/to/deployer-keypair.json \
#   PROGRAM_KEYPAIR=/path/to/wakepool-program-keypair.json \
#   ./scripts/deploy-devnet.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="${HOME}/.local/share/solana/install/active_release/bin:${HOME}/.avm/bin:${PATH}"

: "${DEPLOYER:?Set DEPLOYER to the deployer keypair JSON path}"
: "${PROGRAM_KEYPAIR:?Set PROGRAM_KEYPAIR to the program keypair JSON path}"

EXPECTED_PROGRAM="6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg"
EXPECTED_DEPLOYER="2ZmJoqvpPt6mVxjLr8UKavkqRC68kSoPphMnSThizHf2"

DEPLOYER_PUB="$(solana-keygen pubkey "$DEPLOYER")"
PROGRAM_PUB="$(solana-keygen pubkey "$PROGRAM_KEYPAIR")"

if [[ "$PROGRAM_PUB" != "$EXPECTED_PROGRAM" ]]; then
  echo "PROGRAM_KEYPAIR is ${PROGRAM_PUB}, expected ${EXPECTED_PROGRAM}" >&2
  exit 1
fi
if [[ "$DEPLOYER_PUB" != "$EXPECTED_DEPLOYER" ]]; then
  echo "DEPLOYER is ${DEPLOYER_PUB}, expected ${EXPECTED_DEPLOYER}" >&2
  exit 1
fi
if [[ "$DEPLOYER_PUB" == "$PROGRAM_PUB" ]]; then
  echo "DEPLOYER must be a separate wallet from the program id" >&2
  exit 1
fi

solana config set --url devnet --keypair "$DEPLOYER" >/dev/null
BALANCE="$(solana balance "$DEPLOYER_PUB" --url devnet | awk '{print $1}')"
echo "Deployer ${DEPLOYER_PUB}"
echo "Balance  ${BALANCE} SOL"
echo "Program  ${PROGRAM_PUB}"
echo "Upgrade authority will be the deployer, not the program id."

mkdir -p "${ROOT}/program/target/deploy"
cp "$PROGRAM_KEYPAIR" "${ROOT}/program/target/deploy/wakepool-keypair.json"

(
  cd "${ROOT}/program"
  anchor build
)

BUILT_PUB="$(solana-keygen pubkey "${ROOT}/program/target/deploy/wakepool-keypair.json")"
if [[ "$BUILT_PUB" != "$EXPECTED_PROGRAM" ]]; then
  echo "Build keypair is ${BUILT_PUB}, expected ${EXPECTED_PROGRAM}" >&2
  exit 1
fi

(
  cd "${ROOT}/program"
  anchor deploy --provider.cluster devnet --provider.wallet "$DEPLOYER"
)

echo
echo "Deployed ${PROGRAM_PUB}"
echo "https://explorer.solana.com/address/${PROGRAM_PUB}?cluster=devnet"
solana program show "$PROGRAM_PUB" --url devnet
echo "Remaining: $(solana balance "$DEPLOYER_PUB" --url devnet)"
