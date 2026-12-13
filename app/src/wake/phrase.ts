/**
 * "Type a phrase" mission. Four short, unrelated words: easy awake, slow and
 * error-prone half asleep. The input box blocks paste, autofill and keyboard
 * suggestions (see `acceptKeystroke`), so the phrase has to be typed.
 */

// prettier-ignore
export const PHRASE_WORDS = [
  'amber', 'anchor', 'apple', 'arrow', 'basket', 'beach', 'border', 'bridge', 'butter', 'cabin',
  'candle', 'carpet', 'castle', 'cedar', 'cherry', 'cloud', 'copper', 'cotton', 'desert', 'dragon',
  'eagle', 'engine', 'falcon', 'forest', 'garden', 'ginger', 'glass', 'harbor', 'island', 'jacket',
  'kettle', 'ladder', 'lemon', 'marble', 'meadow', 'mirror', 'morning', 'needle', 'orange', 'pepper',
  'pillow', 'planet', 'pocket', 'rabbit', 'river', 'rocket', 'saddle', 'silver', 'spoon', 'summer',
  'tiger', 'timber', 'tunnel', 'velvet', 'violet', 'walnut', 'window', 'winter', 'yellow', 'zebra',
] as const

export const PHRASE_WORD_COUNT = 4

/** Distinct words, so a typo in one can't be "fixed" by repeating another. */
export function makePhrase(rng: () => number = Math.random, count = PHRASE_WORD_COUNT): string {
  const pool = [...PHRASE_WORDS]
  const out: string[] = []
  while (out.length < count && pool.length > 0) {
    const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length))
    out.push(pool.splice(index, 1)[0]!)
  }
  return out.join(' ')
}

export function normalizePhrase(text: string) {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

export type PhraseProgress = {
  /** Characters of the target matched so far, from the start. */
  correct: number
  /** The input has a character that doesn't match the target. */
  typo: boolean
  done: boolean
}

export function phraseProgress(target: string, input: string): PhraseProgress {
  const want = normalizePhrase(target)
  // Keep a trailing space while typing ("river " is on track for "river tiger").
  const got = input.toLowerCase().replace(/\s+/g, ' ').replace(/^ /, '')
  let correct = 0
  while (correct < got.length && correct < want.length && got[correct] === want[correct]) correct += 1
  // A trailing space after the last word is fine.
  const typo = correct < got.length && !(correct === want.length && got.slice(correct).trim() === '')
  return { correct, typo, done: !typo && normalizePhrase(got) === want }
}

export type KeystrokeVerdict = { accept: true } | { accept: false; reason: 'paste' }

/**
 * A real keyboard changes the text one character at a time (or deletes).
 * A jump of more than two characters is paste, autofill or a suggestion
 * strip, so it's refused and counted in the evidence.
 */
export function acceptKeystroke(previous: string, next: string): KeystrokeVerdict {
  if (next.length <= previous.length) return { accept: true }
  if (next.length - previous.length > 2) return { accept: false, reason: 'paste' }
  return { accept: true }
}
