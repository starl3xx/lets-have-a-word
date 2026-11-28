/**
 * Client-safe guess validation.
 *
 * Split out of word-lists.ts so pages/index.tsx can give typing feedback
 * without dragging that module's `import { randomInt } from 'crypto'` — and
 * with it Next's ~100 KB gz crypto-browserify polyfill — into the client
 * bundle. Nothing in this file may import 'crypto' or any other Node
 * built-in; answer selection stays in word-lists.ts, which the client never
 * imports.
 *
 * The client check is UX only. /api/guess re-validates every submission
 * server-side and remains the authority.
 */

import { WORDS } from '../data/guess_words_clean';
import { WORDS_THROUGH_ROUND_40 } from '../data/words_through_round_40';

/**
 * Pre-compute Set for O(1) lookup instead of O(n) includes()
 * CRITICAL: Using includes() on ~4000 words blocks input rendering!
 *
 * This Set is created once at module load time for optimal performance.
 */
const WORDS_SET = new Set(WORDS);

/**
 * The list round 40 plays with, as a Set for the same O(1) reason.
 *
 * TEMPORARY. See src/data/words_through_round_40.ts: this and everything
 * below that reads it can be deleted once round 41 is underway.
 */
const ROUND_40_WORDS_SET = new Set(WORDS_THROUGH_ROUND_40);

/**
 * First round that plays with the round-41 cleanup (509 words out, 304 in).
 *
 * Round 40 was live when the cleanup landed. Its answer, bonus words and
 * burn words were committed onchain from the earlier list, so in round 40
 * every word of that list must stay guessable, and no addition may count.
 *
 * This holds only if round 40 is still live when the change deploys. If
 * round 41 started first, its words came from the earlier list too, and
 * this number must move to the first round created after the deploy.
 */
export const WORD_LIST_CHANGE_ROUND = 41;

/**
 * Check if a word is a valid guess against the CURRENT list.
 *
 * Use this where no round is in scope, such as answer-candidate validation
 * at round creation. Anything that decides whether a real guess counts must
 * use isValidGuessForRound.
 */
export function isValidGuess(word: string): boolean {
  const normalized = word.toUpperCase().trim();
  return WORDS_SET.has(normalized);
}

/**
 * Check if a word is a valid guess IN A GIVEN ROUND.
 *
 * roundId is required rather than optional on purpose: an optional one would
 * default some future caller to the wrong list silently.
 */
export function isValidGuessForRound(word: string, roundId: number): boolean {
  const normalized = word.toUpperCase().trim();
  return wordSetForRound(roundId).has(normalized);
}

/**
 * Check if a word is in EITHER list: the current one or round 40's.
 *
 * For the cheap check before the round is known (submitGuess step 3).
 * isValidGuessForRound then decides for the real round.
 */
export function isValidGuessInAnyList(word: string): boolean {
  const normalized = word.toUpperCase().trim();
  return WORDS_SET.has(normalized) || ROUND_40_WORDS_SET.has(normalized);
}

/**
 * The typing hint: may this word be submitted?
 *
 * It fails OPEN. It must never block a word the live round accepts, because
 * a blocked word cannot be submitted at all, while a word the server
 * refuses costs nothing (no guess is consumed). So:
 * - a known round 41 or later uses the current list exactly: round ids only
 *   go up, so that knowledge cannot be out of date in the wrong direction;
 * - otherwise (round 40, or no round known yet, which the API sends as 0)
 *   either list counts, in case the client's round 40 is stale.
 */
export function isValidGuessForTyping(word: string, liveRoundId: number | null): boolean {
  return liveRoundId !== null && liveRoundId >= WORD_LIST_CHANGE_ROUND
    ? isValidGuess(word)
    : isValidGuessInAnyList(word);
}

/**
 * Every word playable in a given round: the wheel, and the dictionary size
 * Superguess pricing counts down from.
 */
export function getWordsForRound(roundId: number): string[] {
  return roundId >= WORD_LIST_CHANGE_ROUND ? [...WORDS] : [...WORDS_THROUGH_ROUND_40];
}

/** How many words a round plays with, without copying the list. */
export function getWordCountForRound(roundId: number): number {
  return roundId >= WORD_LIST_CHANGE_ROUND ? WORDS.length : WORDS_THROUGH_ROUND_40.length;
}

function wordSetForRound(roundId: number): Set<string> {
  return roundId >= WORD_LIST_CHANGE_ROUND ? WORDS_SET : ROUND_40_WORDS_SET;
}
