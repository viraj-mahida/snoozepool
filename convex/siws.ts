"use node"

import { ConvexError, v } from 'convex/values'
import nacl from 'tweetnacl'
import { PublicKey } from '@solana/web3.js'
import { action } from './_generated/server'
import { internal } from './_generated/api'

/** The app's sign-in domain. Must match the app (app/src/state/session.tsx). */
export const LOGIN_DOMAIN = 'wakepool.app'

export function loginMessage(owner: string, nonce: string) {
  return `SnoozePool login\nDomain: ${LOGIN_DOMAIN}\nAddress: ${owner}\nNonce: ${nonce}`
}

export const login = action({
  args: { owner: v.string(), nonce: v.string(), signature: v.string() },
  returns: v.object({ session: v.string() }),
  handler: async (ctx, { owner, nonce, signature }) => {
    let pubkey: PublicKey
    try {
      pubkey = new PublicKey(owner)
    } catch {
      throw new ConvexError('That is not a wallet address')
    }
    if (!PublicKey.isOnCurve(pubkey.toBytes())) throw new ConvexError('That is not a wallet address')

    const message = new TextEncoder().encode(loginMessage(owner, nonce))
    let sig: Uint8Array
    try {
      sig = Uint8Array.from(Buffer.from(signature, 'base64'))
    } catch {
      throw new ConvexError('Sign-in failed')
    }
    if (sig.length > 64) sig = sig.slice(sig.length - 64)
    if (sig.length !== 64 || !nacl.sign.detached.verify(message, sig, pubkey.toBytes())) {
      throw new ConvexError('Sign-in failed')
    }

    // Only now use up the nonce, so a bad signature can't burn it.
    const session: string = await ctx.runMutation(internal.session.redeemNonce, {
      nonce,
      owner: pubkey.toBase58(),
    })
    return { session }
  },
})
