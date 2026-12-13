import { ConvexError, v } from 'convex/values'
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from './_generated/server'

const NONCE_MS = 10 * 60 * 1000
/** App sessions last 30 days, then the wallet signs in again. */
export const SESSION_MS = 30 * 24 * 60 * 60 * 1000
const GC_BATCH = 128

/** Rows from older builds have no expiresAt; they expire 30 days after creation. */
export function sessionExpiry(row: { expiresAt?: number; _creationTime: number }) {
  return row.expiresAt ?? row._creationTime + SESSION_MS
}

export async function hashToken(token: string) {
  const bytes = new TextEncoder().encode(token)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function ownerFromSession(ctx: QueryCtx | MutationCtx, session: string) {
  const tokenHash = await hashToken(session)
  const row = await ctx.db
    .query('sessions')
    .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
    .first()
  // In a query, Date.now() is the time the query ran. A live subscription
  // may keep an expired session for a while, but every write checks again.
  if (!row || sessionExpiry(row) <= Date.now()) throw new ConvexError('Sign in from settings')
  return row.owner
}

export const challenge = mutation({
  args: {},
  returns: v.object({ nonce: v.string() }),
  handler: async (ctx) => {
    const nonce = [...crypto.getRandomValues(new Uint8Array(16))]
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
    const now = Date.now()
    // Clean up a few expired nonces on the way; the cron does the rest.
    const stale = await ctx.db
      .query('loginNonces')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(4)
    for (const row of stale) await ctx.db.delete(row._id)
    await ctx.db.insert('loginNonces', { nonce, expiresAt: now + NONCE_MS })
    return { nonce }
  },
})

async function useNonce(ctx: MutationCtx, nonce: string) {
  const row = await ctx.db
    .query('loginNonces')
    .withIndex('by_nonce', (q) => q.eq('nonce', nonce))
    .unique()
  if (!row || row.expiresAt < Date.now()) throw new ConvexError('Sign-in expired. Try again.')
  await ctx.db.delete(row._id)
}

async function newSession(ctx: MutationCtx, owner: string) {
  const existing = await ctx.db
    .query('sessions')
    .withIndex('by_owner', (q) => q.eq('owner', owner))
    .take(8)
  for (const row of existing) await ctx.db.delete(row._id)
  const token = [...crypto.getRandomValues(new Uint8Array(32))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  await ctx.db.insert('sessions', {
    tokenHash: await hashToken(token),
    owner,
    expiresAt: Date.now() + SESSION_MS,
  })
  return token
}

/**
 * Called by siws.login only after the signature checks out, so a bad
 * signature can't burn someone else's nonce. Uses the nonce and creates the
 * session in one transaction.
 */
export const redeemNonce = internalMutation({
  args: { nonce: v.string(), owner: v.string() },
  returns: v.string(),
  handler: async (ctx, { nonce, owner }) => {
    await useNonce(ctx, nonce)
    return await newSession(ctx, owner)
  },
})

export const createSession = internalMutation({
  args: { owner: v.string() },
  returns: v.string(),
  handler: async (ctx, { owner }) => newSession(ctx, owner),
})

export const lookup = internalQuery({
  args: { session: v.string() },
  returns: v.string(),
  handler: async (ctx, { session }) => ownerFromSession(ctx, session),
})

export const me = query({
  args: { session: v.string() },
  returns: v.union(v.object({ owner: v.string() }), v.null()),
  handler: async (ctx, { session }) => {
    try {
      return { owner: await ownerFromSession(ctx, session) }
    } catch {
      return null
    }
  },
})

export const revoke = internalMutation({
  args: { session: v.string() },
  returns: v.null(),
  handler: async (ctx, { session }) => {
    const tokenHash = await hashToken(session)
    const rows = await ctx.db
      .query('sessions')
      .withIndex('by_tokenHash', (q) => q.eq('tokenHash', tokenHash))
      .take(16)
    for (const row of rows) await ctx.db.delete(row._id)
    return null
  },
})

/** Cron: delete expired login nonces and sessions in small batches. */
export const collectExpired = internalMutation({
  args: {},
  returns: v.object({ nonces: v.number(), sessions: v.number() }),
  handler: async (ctx) => {
    const now = Date.now()
    const nonces = await ctx.db
      .query('loginNonces')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(GC_BATCH)
    for (const row of nonces) await ctx.db.delete(row._id)
    // Rows with no expiresAt sort first, so older-build sessions are
    // dated (or deleted) here as well.
    const sessions = await ctx.db
      .query('sessions')
      .withIndex('by_expiresAt', (q) => q.lt('expiresAt', now))
      .take(GC_BATCH)
    let deleted = 0
    for (const row of sessions) {
      const expiresAt = sessionExpiry(row)
      if (expiresAt <= now) {
        await ctx.db.delete(row._id)
        deleted += 1
      } else {
        await ctx.db.patch(row._id, { expiresAt })
      }
    }
    return { nonces: nonces.length, sessions: deleted }
  },
})
