import { ConvexError, v } from 'convex/values'
import { internalMutation } from './_generated/server'

const COOLDOWN_MS = 60 * 60 * 1000

export const reserveDrip = internalMutation({
  args: { wallet: v.string() },
  returns: v.null(),
  handler: async (ctx, { wallet }) => {
    const existing = await ctx.db
      .query('faucetClaims')
      .withIndex('by_wallet', (q) => q.eq('wallet', wallet))
      .unique()
    const now = Date.now()
    if (existing && now - existing.claimedAt < COOLDOWN_MS) {
      const minutes = Math.ceil((COOLDOWN_MS - (now - existing.claimedAt)) / 60_000)
      throw new ConvexError(`Test SKR was already sent. Try again in ${minutes} minutes.`)
    }
    if (existing) await ctx.db.patch(existing._id, { claimedAt: now })
    else await ctx.db.insert('faucetClaims', { wallet, claimedAt: now })
    return null
  },
})

export const releaseDrip = internalMutation({
  args: { wallet: v.string() },
  returns: v.null(),
  handler: async (ctx, { wallet }) => {
    const existing = await ctx.db
      .query('faucetClaims')
      .withIndex('by_wallet', (q) => q.eq('wallet', wallet))
      .unique()
    if (existing) await ctx.db.patch(existing._id, { claimedAt: 0 })
    return null
  },
})
