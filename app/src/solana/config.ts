import { address } from '@solana/kit'

export const PROGRAM_ID = address('6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg')
export const SKR_MINT = address(
  process.env.EXPO_PUBLIC_SKR_MINT?.trim() || '9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd',
)
export const TOKEN_PROGRAM_ID = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const ASSOCIATED_TOKEN_PROGRAM_ID = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const SYSTEM_PROGRAM_ID = address('11111111111111111111111111111111')

export const STATUS_COMMITTED = 0
export const STATUS_AWAKE = 1
export const STATUS_MISSED = 2
/** Checked in without the confirm (the app sends both together; an older app may not). Can confirm for 10 minutes. */
export const STATUS_CHECKED_IN = 3
