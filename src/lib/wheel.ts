/**
 * Wheel & Visual State
 * Milestone 2.3, updated for Milestone 4.10
 *
 * Implements:
 * - Global wheel with all GUESS_WORDS
 * - Per-word status derivation (unguessed/wrong/winner)
 * - Round status (prize pool + global guess count)
 * - Top ticker data
 */

import { db } from '../db';
import { guesses, rounds, packPurchases } from '../db/schema';
import { eq, and, sum, count } from 'drizzle-orm';
import { getWordsForRound } from './word-validation';
import { getActiveRound, ensureActiveRound } from './rounds';
import type { WheelWord, WheelWordStatus, WheelResponse } from '../types';
import { getEthUsdPrice } from './prices';
import { getTop10LockStatus, TOP10_LOCK_AFTER_GUESSES } from './top10-lock';
import { usdCentsForTokens, usdPriceToE18 } from './word-amounts';

/**
 * Round Status - displayed in top ticker
 * Milestone 3.2: Polished with live data and USD conversion
 * Milestone 7.x: Added Top-10 lock status fields
 */
export interface RoundStatus {
  roundId: number;
  prizePoolEth: string; // Decimal as string
  prizePoolUsd?: string; // Optional USD conversion
  /**
   * Which asset this round pays in. 'eth' for rounds 1-33, 'word' for 34+.
   *
   * Sent to the client on every round-state poll so the UI renders a round in
   * the currency it was actually seeded in, rather than inferring from a build
   * flag — the archive shows old and new rounds side by side.
   */
  prizeCurrency: 'eth' | 'word';
  /**
   * Prize pool in $WORD wei, as a decimal string. Present only on 'word'
   * rounds. A string because the pool is ~1e26 wei, far past Number.MAX_SAFE_INTEGER,
   * and JSON has no bigint.
   */
  prizePoolWord?: string;
  globalGuessCount: number; // Total guesses for this round
  lastUpdatedAt: string; // ISO timestamp when status was computed
  roundStartedAt?: string; // ISO timestamp when round started
  // Top-10 lock status (Milestone 7.x)
  top10LockAfterGuesses: number; // Threshold (750 for rounds 1-3, 850 for round 4+)
  top10GuessesRemaining: number; // Guesses until lock (0 if locked)
  top10Locked: boolean; // true if globalGuessCount >= threshold
  // Social proof
  packBuyerCount?: number; // Total packs purchased this round (sum of all pack purchases)
  // Milestone 15: Superguess status
  superguessActive?: boolean; // true if a Superguess session is currently active
  superguessEligible?: boolean; // true if globalGuessCount >= 850 and no active session/cooldown
}

/**
 * Get ETH to USD conversion rate
 * Milestone 4.12: Uses CoinGecko API with fallback to env var
 *
 * @deprecated Use getEthUsdPrice() from './prices' directly for async fetching
 * Kept for backwards compatibility only
 *
 * @returns Current ETH/USD rate from env var (default 3000)
 */
export function getEthUsdRate(): number {
  const envRate = process.env.ETH_USD_RATE;
  if (envRate) {
    const parsed = parseFloat(envRate);
    if (!isNaN(parsed) && parsed > 0) {
      return parsed;
    }
  }
  // Default placeholder rate
  return 3000;
}

/**
 * Get wheel words with status for a round
 * Milestone 4.10: Returns all GUESS_WORDS with derived status
 *
 * Status derivation:
 * - "winner" if word was correctly guessed (exists in guesses with isCorrect = true)
 * - "wrong" if word exists in wrong guesses for this round
 * - "unguessed" for all other words (INCLUDING the answer if not yet guessed!)
 *
 * CRITICAL: Never reveal the answer by marking it as 'winner' before it's guessed!
 *
 * @param roundId - The round to get words for
 * @returns Array of WheelWord objects with status
 */
export async function getWheelWordsForRound(roundId: number): Promise<WheelWord[]> {
  console.log(`[getWheelWordsForRound] Fetching wheel words for round ${roundId}`);

  // Get all guessable words (these form the complete wheel).
  // Round-aware: round 40's wheel shows the list round 40 started with, so
  // words added in the round-41 cleanup never appear on it and removed ones
  // stay.
  const allGuessWords = getWordsForRound(roundId);
  console.log(`[getWheelWordsForRound] Total GUESS_WORDS: ${allGuessWords.length}`);

  // Get all guesses for this round (both correct and incorrect).
  //
  // CRITICAL: ineligible-winner rows must be observably indistinguishable
  // from regular wrong guesses on the wheel. The original Round-29-anti-bot
  // approach excluded them entirely, which created a side channel — the
  // bot's correct word stayed "unguessed" while every real wrong guess
  // turned "wrong," letting an attacker compare wheel states to identify
  // the answer. So we DO fetch them, treat them as wrong on the wheel, but
  // never let them set winnerWord.
  const allGuessesData = await db
    .select({
      word: guesses.word,
      isCorrect: guesses.isCorrect,
      isIneligibleWinner: guesses.isIneligibleWinner,
    })
    .from(guesses)
    .where(eq(guesses.roundId, roundId));

  // Build sets for O(1) lookup
  const wrongGuessSet = new Set<string>();
  let winnerWord: string | null = null;

  for (const guess of allGuessesData) {
    // Only ELIGIBLE correct guesses set the winner. Ineligible-winner rows
    // fall through to the wrong bucket so the wheel renders them like any
    // other wrong guess.
    if (guess.isCorrect && !guess.isIneligibleWinner) {
      winnerWord = guess.word.toUpperCase();
    } else {
      // Covers regular wrong guesses (isCorrect=false) and ineligible
      // correct guesses (isCorrect=true, isIneligibleWinner=true).
      wrongGuessSet.add(guess.word.toUpperCase());
    }
  }

  console.log(`[getWheelWordsForRound] Found ${wrongGuessSet.size} wrong guesses`);
  console.log(`[getWheelWordsForRound] Winner word: ${winnerWord || 'none yet'}`);

  // Derive status for each word
  // CRITICAL: Only mark as 'winner' if it was ACTUALLY GUESSED correctly
  const wheelWords: WheelWord[] = allGuessWords.map((word) => {
    const upperWord = word.toUpperCase();
    let status: WheelWordStatus = 'unguessed';

    if (winnerWord && upperWord === winnerWord) {
      // Word was correctly guessed → show as winner
      status = 'winner';
    } else if (wrongGuessSet.has(upperWord)) {
      // Word was guessed but wrong → show as wrong
      status = 'wrong';
    }
    // Otherwise stays 'unguessed' (even if it's the answer!)

    return {
      word: upperWord,
      status,
    };
  });

  // Sort alphabetically by word
  wheelWords.sort((a, b) => a.word.localeCompare(b.word));

  console.log(`[getWheelWordsForRound] Returning ${wheelWords.length} words with statuses`);
  const statusCounts = wheelWords.reduce((acc, w) => {
    acc[w.status] = (acc[w.status] || 0) + 1;
    return acc;
  }, {} as Record<WheelWordStatus, number>);
  console.log(`[getWheelWordsForRound] Status breakdown:`, statusCounts);

  return wheelWords;
}

/**
 * Get global guess count for a round
 *
 * Counts all guesses (correct + incorrect) for this round.
 * Does NOT include seed words (they're not real guesses).
 *
 * @param roundId - The round to count guesses for
 * @returns Total number of guesses
 */
export async function getGlobalGuessCount(roundId: number): Promise<number> {
  // COUNT(*) in the database, not every row over the wire.
  //
  // This selected one column for every guess in the round and returned
  // `result.length` — so a late round shipped ~4,400 rows across the network to
  // produce a single integer. It runs on /api/round-state, which the top ticker
  // polls, so the cost is paid repeatedly by every connected player rather than
  // once.
  const [result] = await db
    .select({ count: count() })
    .from(guesses)
    .where(eq(guesses.roundId, roundId));

  return result?.count ?? 0;
}

/**
 * Get round status (for top ticker)
 * Milestone 4.12: Returns live data with CoinGecko ETH/USD conversion
 * Milestone 7.x: Added Top-10 lock status fields
 *
 * Returns:
 * - Current prize pool (in ETH)
 * - Approximate USD value (from CoinGecko API with 1-min cache)
 * - Global guess count (total guesses, not seed words)
 * - Top-10 lock status and remaining guesses
 * - Timestamp when computed
 *
 * @param roundId - The round to get status for
 * @returns Round status object
 */
export async function getRoundStatus(roundId: number): Promise<RoundStatus> {
  // Get round data
  const [round] = await db
    .select()
    .from(rounds)
    .where(eq(rounds.id, roundId))
    .limit(1);

  if (!round) {
    throw new Error(`Round ${roundId} not found`);
  }

  // Get global guess count, ETH/USD price, and total packs purchased in parallel
  const [globalGuessCount, ethUsdRate, packCountResult] = await Promise.all([
    getGlobalGuessCount(roundId),
    getEthUsdPrice(),
    db.select({ total: sum(packPurchases.packCount) })
      .from(packPurchases)
      .where(eq(packPurchases.roundId, roundId)),
  ]);
  const packBuyerCount = Number(packCountResult[0]?.total) || 0;

  // Convert prize pool to USD if rate is available
  const prizePoolEthNum = parseFloat(round.prizePoolEth);
  let prizePoolUsd = ethUsdRate != null
    ? (prizePoolEthNum * ethUsdRate).toFixed(2)
    : undefined;

  // A $WORD round's ≈$ headline tracks the LIVE market (user decision,
  // 2026-08-18): the SEED stays frozen at its USD target — all payout and
  // seeding math still uses the round's stored snapshot — but the info bar's
  // display floats so a market-cap move shows up in the prize's worth. The
  // live price is redis-cached ~5 minutes (one external fetch per TTL, not
  // per player), and the seed snapshot is the fallback so the bar never
  // blanks when the oracle is unreachable.
  const isWordRound = round.prizeCurrency === 'word';
  if (isWordRound) {
    let priceE18 = round.seedPriceE18 ? BigInt(round.seedPriceE18) : 0n;
    try {
      const { getCachedWordPriceUsd } = await import('./word-oracle');
      const livePriceUsd = await getCachedWordPriceUsd();
      if (livePriceUsd && livePriceUsd > 0) {
        priceE18 = usdPriceToE18(livePriceUsd);
      }
    } catch {
      // The frozen seed snapshot stands.
    }
    const poolWei = BigInt(round.prizePoolWord ?? '0');
    prizePoolUsd =
      priceE18 > 0n
        ? (Number(usdCentsForTokens(poolWei, priceE18)) / 100).toFixed(2)
        : undefined;
  }

  // Get Top-10 lock status (pass roundId for historical accuracy: 750 for rounds 1-3, 850 for 4+)
  const top10Status = getTop10LockStatus(globalGuessCount, roundId);

  return {
    roundId: round.id,
    prizePoolEth: round.prizePoolEth,
    prizePoolUsd,
    prizeCurrency: isWordRound ? 'word' : 'eth',
    ...(isWordRound ? { prizePoolWord: round.prizePoolWord ?? '0' } : {}),
    globalGuessCount,
    lastUpdatedAt: new Date().toISOString(),
    // Top-10 lock fields
    top10LockAfterGuesses: top10Status.top10LockAfterGuesses,
    top10GuessesRemaining: top10Status.top10GuessesRemaining,
    top10Locked: top10Status.top10Locked,
    // Social proof
    packBuyerCount,
  };
}

/**
 * Get active round status (for top ticker)
 *
 * Returns status for the currently active round.
 * Automatically creates a round if none exists.
 *
 * @returns Active round status
 */
export async function getActiveRoundStatus(): Promise<RoundStatus> {
  const activeRound = await ensureActiveRound();
  return getRoundStatus(activeRound.id);
}

/**
 * Get wheel data for active round
 * Milestone 4.10: Returns WheelResponse with word statuses
 *
 * Convenience function that returns wheel words for the active round.
 * Automatically creates a round if none exists.
 *
 * @returns WheelResponse with roundId, totalWords, and words with statuses
 */
export async function getActiveWheelData(): Promise<WheelResponse> {
  console.log(`[getActiveWheelData] Getting active wheel data...`);
  const activeRound = await ensureActiveRound();
  console.log(`[getActiveWheelData] Active round ID: ${activeRound.id}`);

  const words = await getWheelWordsForRound(activeRound.id);

  console.log(`[getActiveWheelData] Returning ${words.length} words for round ${activeRound.id}`);

  return {
    roundId: activeRound.id,
    totalWords: words.length,
    words,
  };
}

/**
 * Populate round with seed words
 *
 * @deprecated Milestone 4.11: This function is deprecated and does nothing
 * SEED_WORDS are no longer used. The wheel displays all GUESS_WORDS from the start.
 * Kept for backwards compatibility with existing imports only.
 *
 * @param roundId - Round ID (ignored)
 * @param count - Number of seed words (ignored)
 */
export async function populateRoundSeedWords(
  roundId: number,
  count: number = 30
): Promise<void> {
  console.log(`[populateRoundSeedWords] DEPRECATED: No-op, SEED_WORDS no longer used (Milestone 4.11)`);
  // No-op: SEED_WORDS are deprecated
  return;
}
