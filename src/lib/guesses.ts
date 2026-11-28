import { db, guesses, users, rounds, roundBonusWords, roundBurnWords, bonusWordClaims, userBadges, xpEvents, wordRewards } from '../db';
import { eq, and, or, desc, sql, count, isNull } from 'drizzle-orm';
import * as Sentry from '@sentry/nextjs';
import type { SubmitGuessResult, SubmitGuessParams, TopGuesser, Round } from '../types';
import type { RoundBonusWordRow } from '../db/schema';
import { checkBurnWordMatch, handleBurnWordWin } from './burn-words';
import { getActiveRound, getActiveRoundForUpdate } from './rounds';
import { isValidGuessForRound, isValidGuessInAnyList } from './word-validation';
import { applyPaidGuessEconomicEffects, resolveRoundAndCreatePayouts } from './economics';
import { DAILY_LIMITS_RULES } from './daily-limits';
import { checkAndAnnounceJackpotMilestones, checkAndAnnounceGuessMilestones, announceBonusWordFound } from './announcer';
import { logGuessEvent, logReferralEvent, logAnalyticsEvent, AnalyticsEventTypes } from './analytics';
import { isDevModeEnabled, getDevFixedSolution } from './devGameState';
import { TOP10_LOCK_AFTER_GUESSES } from './top10-lock';
import { invalidateRoundCaches, invalidateOnRoundTransition, invalidateUserCaches, invalidateTopGuessersCache } from './redis';
import { getPlaintextAnswer } from './encryption';
import {
  isSuperguessFeatureEnabled,
  getActiveSuperguess,
  recordSuperguessGuess,
  completeSuperguessSession,
  getSuperguessUsername,
} from './superguess';

import { logXpEvent } from './xp';
import { getUserByFid as getNeynarUserByFid } from './farcaster';
import { isRewardGateEnabled } from '../../config/economy';
import { formatWordAmountCompact } from './prize-display';

/**
 * Normalize a guess word
 * - Trim whitespace
 * - Convert to uppercase
 * - Return normalized string
 */
function normalizeWord(word: string): string {
  return word.trim().toUpperCase();
}

/**
 * Validate word format
 * - Must be exactly 5 letters
 * - Must be alphabetic (A-Z only)
 */
function validateWordFormat(word: string): { valid: boolean; reason?: 'not_5_letters' | 'non_alpha' } {
  if (word.length !== 5) {
    return { valid: false, reason: 'not_5_letters' };
  }

  if (!/^[A-Z]+$/.test(word)) {
    return { valid: false, reason: 'non_alpha' };
  }

  return { valid: true };
}

/**
 * Check if a word has already been guessed incorrectly in this round
 * (Global deduplication - prevent anyone from re-guessing wrong words)
 *
 * Includes is_ineligible_winner=true rows so a sybil's correct guess is
 * observably indistinguishable from a regular wrong guess: a bot using a
 * second account to retest the same word receives `already_guessed_word`
 * exactly as they would for a normal duplicate. Without this, the bot
 * could compare responses (`already_guessed_word` vs `incorrect`) to
 * identify the answer. Side effect: once an ineligible-winner row exists
 * for a word, that word can no longer be won this round — operators can
 * audit `WHERE is_ineligible_winner = true` and cancel the round if
 * needed.
 */
async function hasBeenGuessedIncorrectly(roundId: number, word: string): Promise<boolean> {
  const result = await db
    .select({ id: guesses.id })
    .from(guesses)
    .where(
      and(
        eq(guesses.roundId, roundId),
        eq(guesses.word, word),
        or(
          eq(guesses.isCorrect, false),
          eq(guesses.isIneligibleWinner, true)
        )
      )
    )
    .limit(1);

  return result.length > 0;
}

/**
 * Get the count of guesses a user has made in a round
 */
export async function getGuessCountForUserInRound(fid: number, roundId: number): Promise<number> {
  const result = await db
    .select({ count: count() })
    .from(guesses)
    .where(
      and(
        eq(guesses.roundId, roundId),
        eq(guesses.fid, fid)
      )
    );

  return result[0]?.count || 0;
}

/**
 * Get the total count of guesses in a round
 * Used for Top-10 lock threshold checking
 */
export async function getTotalGuessCountInRound(roundId: number): Promise<number> {
  const result = await db
    .select({ count: count() })
    .from(guesses)
    .where(eq(guesses.roundId, roundId));

  return result[0]?.count || 0;
}

/**
 * Advisory-lock namespace for per-round guess-index allocation.
 *
 * pg_advisory_xact_lock takes two int4 keys. The first is this constant (ASCII
 * 'LHAW') so the lock can never collide with an advisory lock some other part
 * of the system might one day take on a bare round id; the second is the round
 * id, so allocation in one round never waits on another round.
 */
const GUESS_INDEX_LOCK_NAMESPACE = 0x4c484157; // 'LHAW'

/**
 * Allocate the next guess index for a round. Returns a 1-based index
 * (first guess = 1). MUST be called inside the transaction that performs the
 * INSERT which uses the value — `tx` is required for that reason.
 *
 * WHY THE LOCK. This was `count(*) + 1` with no lock at all, under a comment
 * that claimed it used SELECT FOR UPDATE. Two guesses landing in the same
 * round in the same moment both read the same count and were both written
 * with the same guess_index_in_round, and a duplicate index is exactly what
 * makes collectPendingGuesses refuse a whole round ("Refusing to commit a log
 * with a gap") — the leading explanation for round 34's onchain guess log
 * stopping at 19 of 3,236 guesses. It is also the race that forces
 * awardTrailblazerForRound to fall back to MIN(guesses.id) rather than trust
 * index 1.
 *
 * WHY TWO STATEMENTS AND NOT ONE. A single `INSERT ... SELECT max(...) + 1`
 * cannot replace this, even with the lock inside it. Under READ COMMITTED the
 * statement's snapshot is taken when the statement begins, so a statement that
 * waits for the advisory lock part-way through still reads a snapshot from
 * before it waited and cannot see the row the other transaction committed
 * while it waited. The lock has to finish in a statement of its own.
 *
 * WHY MAX+1 AND NOT COUNT+1 — it is both more correct and cheaper:
 *  - monotonic, so rows with a NULL index (legacy rows that COUNT still
 *    counted, pushing every later index past its true position) stop
 *    manufacturing holes, which wedge the log exactly as duplicates do;
 *  - it never re-issues an index that historical data already holds, so a
 *    round that already contains duplicates simply continues past its
 *    high-water mark. Nothing throws, nothing is renumbered;
 *  - guesses_round_guess_index_idx is (round_id, guess_index_in_round), so
 *    this is one index descent, where COUNT(*) walked every index entry in
 *    the round — 3,236 of them late in round 34. The added lock round-trip is
 *    paid back by the read it replaces.
 *
 * A UNIQUE (round_id, guess_index_in_round) constraint would be a stronger
 * guard, but it cannot be built while the rounds that already contain
 * duplicates still contain them, and it would mean a hand-run migration
 * against a live table mid-round. The lock needs no migration.
 *
 * This is deliberately NOT the Redis mutex that rounds.ts uses for round
 * creation. That one has to span serverless invocations sharing no connection
 * and is held for the ~25 seconds a round start takes. This one is held for
 * the few milliseconds between allocation and COMMIT, on the connection the
 * transaction already owns, and it releases on ROLLBACK too — a failed guess
 * cannot wedge the round.
 *
 * LOCK ORDER — TAKE THIS LOCK BEFORE ANY LOCK ON THE ROUNDS ROW. Not a style
 * preference; it is the only order that cannot deadlock, and getting it wrong
 * once already did (see acquireWinnerRoundLocks below). The reason the rounds
 * row is involved at all is invisible in the source: `guesses.round_id`
 * carries `guesses_round_id_rounds_id_fk`, so every INSERT INTO guesses takes
 * FOR KEY SHARE on its rounds row to stop the parent key moving underneath it.
 * FOR KEY SHARE conflicts with FOR UPDATE. So every guess path — the four that
 * insert in this file (bonus, ineligible winner, winner, incorrect) and the
 * burn-word path in burn-words.ts — already ends up holding (1) this advisory
 * lock, then (2) a lock on the rounds row, whether or not its author knew
 * about (2). Any caller that takes a rounds-row lock
 * FIRST and this one SECOND therefore closes an ABBA cycle with every ordinary
 * guess in flight, and PostgreSQL resolves that by killing one of them.
 *
 * Nothing here can be reordered away: the FK lock is implicit and a guess
 * cannot be inserted without it, so this lock is the one that has to come
 * first.
 *
 * Exported only so guess-index-atomicity.test.ts can drive two real concurrent
 * transactions against it; the allocation itself is still internal to the
 * guess paths below.
 */
export async function getNextGuessIndexInRound(roundId: number, tx: typeof db): Promise<number> {
  // Serialise same-round allocation. Released by COMMIT or ROLLBACK.
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${GUESS_INDEX_LOCK_NAMESPACE}::int4, ${roundId}::int4)`
  );

  // Read the high-water mark under that lock, in a statement whose snapshot is
  // therefore taken after every competing allocation has committed.
  const rows = await tx.execute<{ next: number }>(
    sql`SELECT COALESCE(MAX(guess_index_in_round), 0) + 1 AS next
        FROM guesses
        WHERE round_id = ${roundId}`
  );

  return Number(rows[0]?.next ?? 1);
}

/**
 * Take both of the locks the winning guess needs, in the one order the rest of
 * the codebase takes them: the per-round advisory lock first, the rounds row
 * second. Returns the locked round (null if no round is active any more) and
 * the guess index allocated under that advisory lock.
 *
 * WHY THIS EXISTS AS A FUNCTION. The winner transaction is the only place in
 * the repo that locks a rounds row explicitly — `getActiveRoundForUpdate` is
 * the codebase's sole SELECT ... FOR UPDATE and this is its sole caller — so it
 * is the only place that can get the order wrong, and it did: it ran
 * getActiveRoundForUpdate first and allocated second. That is the opposite of
 * every other guess path, each of which takes the advisory lock and then hits
 * the rounds row implicitly through the guesses → rounds foreign key (FOR KEY
 * SHARE, which conflicts with FOR UPDATE). The result was a real ABBA
 * deadlock, reproducible against a live database: an ordinary guess holding
 * the advisory lock queued for the rounds row while the winner, holding the
 * rounds row, queued for the advisory lock. PostgreSQL kills one of the pair,
 * and when the victim was the winner, /api/guess answered HTTP 500 to the
 * player who had just won 80% of the pool.
 *
 * Keeping both acquisitions inside one function is the point: the order is now
 * stated in one place, and guess-index-atomicity.test.ts drives this function
 * under real concurrency, so flipping the two lines back fails a test rather
 * than shipping.
 *
 * SAFE TO ALLOCATE BEFORE THE ROUND IS RE-CHECKED. The allocator is MAX-based,
 * not a sequence, so the ROUND_ALREADY_RESOLVED rollback that may follow burns
 * no index, and pg_advisory_xact_lock is released by that ROLLBACK as surely
 * as by COMMIT.
 */
export async function acquireWinnerRoundLocks(
  roundId: number,
  tx: typeof db
): Promise<{ round: Round | null; guessIndexInRound: number }> {
  // 1. Advisory lock. MUST stay above the rounds-row lock — see the lock-order
  //    note on getNextGuessIndexInRound for why the order is not reversible.
  const guessIndexInRound = await getNextGuessIndexInRound(roundId, tx);

  // 2. Rounds row, FOR UPDATE. Blocks other winning guesses until we commit.
  const round = await getActiveRoundForUpdate(tx);

  return { round, guessIndexInRound };
}

/**
 * Get all wrong words for a round (for wheel UI).
 * Returns alphabetically sorted list of incorrect guesses, with
 * ineligible-winner correct guesses included so they appear on the wheel
 * identically to wrong guesses (no side channel — see
 * hasBeenGuessedIncorrectly for full rationale).
 */
export async function getWrongWordsForRound(roundId: number): Promise<string[]> {
  const result = await db
    .selectDistinct({ word: guesses.word })
    .from(guesses)
    .where(
      and(
        eq(guesses.roundId, roundId),
        or(
          eq(guesses.isCorrect, false),
          eq(guesses.isIneligibleWinner, true)
        )
      )
    )
    .orderBy(guesses.word);

  return result.map(row => row.word);
}

/**
 * Get top guessers for a round
 * Ordered by: guess count DESC, then earliest first guess ASC
 */
export async function getTopGuessersForRound(roundId: number, limit: number = 10): Promise<TopGuesser[]> {
  const result = await db
    .select({
      fid: guesses.fid,
      guessCount: count(guesses.id).as('guess_count'),
      firstGuessAt: sql<Date>`MIN(${guesses.createdAt})`.as('first_guess_at'),
    })
    .from(guesses)
    .where(eq(guesses.roundId, roundId))
    .groupBy(guesses.fid)
    .orderBy(
      desc(sql`guess_count`),
      sql`first_guess_at ASC`
    )
    .limit(limit);

  return result.map(row => ({
    fid: row.fid,
    guessCount: Number(row.guessCount),
    firstGuessAt: new Date(row.firstGuessAt),
  }));
}

/**
 * BONUS WORD REWARD AMOUNT (5M $WORD with 18 decimals)
 *
 * Fallback only. The reward is oracle-priced at $1.50 via
 * resolveBonusWordRewardAmount() below; this is what pays out when no price is
 * available, and it is what rounds 1-33 paid.
 */
const BONUS_WORD_TOKEN_AMOUNT = '5000000000000000000000000'; // 5M * 10^18

/**
 * $WORD wei for one bonus word find, priced at $1.50 when a price is available.
 *
 * Never throws and never blocks the claim: a player who found the word has
 * earned the reward, so a missing oracle degrades to the legacy fixed amount
 * rather than denying it. This is the opposite posture to round seeding, which
 * refuses to proceed without a fresh price — a mispriced seed is a large
 * irreversible commitment, a mispriced $1.50 reward is not.
 */
async function resolveBonusWordRewardAmount(): Promise<string> {
  try {
    const { getRewardPriceE18 } = await import('./word-jackpot-contract');
    const { getBonusWordRewardWei } = await import('../../config/economy');
    const priceE18 = await getRewardPriceE18();
    if (priceE18) {
      const amount = getBonusWordRewardWei(priceE18).toString();
      console.log(`[guesses] Bonus word reward priced by oracle: ${amount} wei`);
      return amount;
    }
  } catch (error) {
    console.warn('[guesses] Bonus word reward pricing failed, using fixed amount:', error);
  }
  return BONUS_WORD_TOKEN_AMOUNT;
}

/**
 * Check if a word is an unclaimed bonus word for a round
 * Returns the bonus word record if found and unclaimed
 * Timeout: 3 seconds max to prevent request hangs
 */
async function checkBonusWordMatch(roundId: number, word: string): Promise<RoundBonusWordRow | null> {
  try {
    // Wrap in timeout to prevent hanging if table doesn't exist or query is slow
    const result = await Promise.race([
      (async () => {
        // Get all unclaimed bonus words for this round
        const bonusWordRecords = await db
          .select()
          .from(roundBonusWords)
          .where(
            and(
              eq(roundBonusWords.roundId, roundId),
              isNull(roundBonusWords.claimedByFid)
            )
          );

        // Check each bonus word (decrypting to compare)
        for (const record of bonusWordRecords) {
          const decryptedWord = getPlaintextAnswer(record.word);
          if (decryptedWord.toUpperCase() === word.toUpperCase()) {
            return record;
          }
        }

        return null;
      })(),
      new Promise<null>((resolve) =>
        setTimeout(() => {
          console.warn(`[guesses] Bonus word check timed out after 3s for round ${roundId}`);
          resolve(null);
        }, 3000)
      ),
    ]);

    return result;
  } catch (error) {
    console.error('[guesses] Error checking bonus word match:', error);
    return null;
  }
}

/**
 * Handle a bonus word win
 * - Mark the bonus word as claimed
 * - Record the guess with isBonusWord=true
 * - Award the BONUS_WORD_FINDER badge
 * - Award 250 XP
 * - Distribute $WORD tokens
 * - Announce the win
 */
async function handleBonusWordWin(
  roundId: number,
  fid: number,
  word: string,
  bonusWord: RoundBonusWordRow,
  isPaidGuess: boolean
): Promise<SubmitGuessResult> {
  console.log(`🎣 BONUS WORD FOUND! FID ${fid} found "${word}" (index ${bonusWord.wordIndex})`);

  // Get user's wallet address for $WORD token distribution
  let walletAddress: string | null = null;
  try {
    const userResult = await db
      .select({ wallet: users.signerWalletAddress })
      .from(users)
      .where(eq(users.fid, fid))
      .limit(1);

    walletAddress = userResult[0]?.wallet ?? null;

    // Fallback to Neynar if no wallet in local database
    if (!walletAddress) {
      console.log(`[guesses] No wallet in DB for FID ${fid}, looking up via Neynar...`);
      const neynarUser = await getNeynarUserByFid(fid);
      walletAddress = neynarUser?.primaryWallet || neynarUser?.signerWallet || neynarUser?.custodyAddress || null;

      if (walletAddress) {
        console.log(`[guesses] Found wallet via Neynar for FID ${fid}: ${walletAddress.slice(0, 10)}...`);

        // Update user record with the wallet for future use
        await db
          .update(users)
          .set({ signerWalletAddress: walletAddress })
          .where(eq(users.fid, fid));
      }
    }
  } catch (error) {
    console.error('[guesses] Error getting user wallet:', error);
  }

  // Use transaction for all database operations
  let guessId: number;
  await db.transaction(async (tx) => {
    // Get the next guess index inside the transaction — same pattern as the
    // wrong-guess and winner paths (it was read outside the tx before).
    const guessIndexInRound = await getNextGuessIndexInRound(roundId, tx);

    // 1. Insert the guess with isBonusWord=true
    // Note: isCorrect is false because it's not the secret word
    const [insertedGuess] = await tx.insert(guesses).values({
      roundId,
      fid,
      word,
      isPaid: isPaidGuess,
      isCorrect: false,
      isBonusWord: true,
      guessIndexInRound,
      createdAt: new Date(),
    }).returning();
    guessId = insertedGuess.id;

    // 2. Mark bonus word as claimed. rewardWithheld is cleared explicitly:
    // a gated finder racing this claim can stamp the flag in the same window,
    // and a real, paid claim must never stay hidden by a stray withheld mark.
    await tx
      .update(roundBonusWords)
      .set({
        claimedByFid: fid,
        claimedAt: new Date(),
        rewardWithheld: false,
      })
      .where(eq(roundBonusWords.id, bonusWord.id));

    // 3. Award BONUS_WORD_FINDER badge (one per user ever)
    await tx
      .insert(userBadges)
      .values({
        fid,
        badgeType: 'BONUS_WORD_FINDER',
        metadata: {
          roundId,
          word,
          bonusWordIndex: bonusWord.wordIndex,
          awardedAt: new Date().toISOString(),
        },
      })
      .onConflictDoNothing(); // User already has badge

    // 3b. Check for DOUBLE_W: count bonus + burn words found by this user in this round
    const [previousBonusClaims, burnWordFinds] = await Promise.all([
      tx
        .select({ count: count() })
        .from(roundBonusWords)
        .where(
          and(
            eq(roundBonusWords.roundId, roundId),
            eq(roundBonusWords.claimedByFid, fid),
            eq(roundBonusWords.rewardWithheld, false),
            // Exclude the current bonus word (already marked claimed above)
            sql`${roundBonusWords.id} != ${bonusWord.id}`
          )
        ),
      tx
        .select({ count: count() })
        .from(roundBurnWords)
        .where(
          and(
            eq(roundBurnWords.roundId, roundId),
            eq(roundBurnWords.finderFid, fid),
            eq(roundBurnWords.rewardWithheld, false)
          )
        ),
    ]);

    const bonusWordsFoundThisRound = (previousBonusClaims[0]?.count ?? 0) + 1; // +1 for current
    const burnWordsFoundThisRound = burnWordFinds[0]?.count ?? 0;
    if (bonusWordsFoundThisRound + burnWordsFoundThisRound >= 2) {
      // Award DOUBLE_W wordmark (fire-and-forget outside transaction)
      setTimeout(async () => {
        try {
          const { checkAndAwardDoubleW } = await import('./wordmarks');
          await checkAndAwardDoubleW(fid, roundId, bonusWordsFoundThisRound, burnWordsFoundThisRound, false);
          console.log(`✌️ Checked DOUBLE_W for FID ${fid}: ${bonusWordsFoundThisRound} bonus + ${burnWordsFoundThisRound} burn words in round ${roundId}`);
        } catch (error) {
          console.error(`[Wordmark] Failed to check DOUBLE_W:`, error);
        }
      }, 0);
    }

    // 4. Award XP (250 XP for bonus word)
    await tx.insert(xpEvents).values({
      fid,
      roundId,
      eventType: 'BONUS_WORD',
      xpAmount: 250,
      metadata: {
        word,
        bonusWordIndex: bonusWord.wordIndex,
      },
    });
  });

  // 5. Distribute $WORD tokens via verified claim (commit-reveal pattern)
  // Contract verifies keccak256(abi.encodePacked(word, salt)) matches stored hash
  let txHash: string | undefined;
  const bonusRewardAmount = await resolveBonusWordRewardAmount();
  if (walletAddress) {
    try {
      console.log(`[guesses] Claiming verified bonus reward for "${word}" to ${walletAddress}...`);
      const { claimBonusRewardOnChain } = await import('./word-manager');
      // Re-add 0x prefix stripped during storage for contract call
      const contractSalt = bonusWord.salt.startsWith('0x') ? bonusWord.salt : '0x' + bonusWord.salt;
      const claimResult = await claimBonusRewardOnChain(
        roundId,
        bonusWord.wordIndex,
        word,
        contractSalt,
        walletAddress,
        bonusRewardAmount
      );
      txHash = claimResult ?? undefined;
      console.log(`[guesses] ✅ Verified bonus reward claimed: ${txHash}`);

      // Update bonus word record with tx hash
      await db
        .update(roundBonusWords)
        .set({ txHash })
        .where(eq(roundBonusWords.id, bonusWord.id));

      // Insert claim record (clanktonAmount is legacy DB column name)
      await db.insert(bonusWordClaims).values({
        bonusWordId: bonusWord.id,
        fid,
        guessId: guessId!,
        clanktonAmount: bonusRewardAmount, // Legacy column name
        walletAddress,
        txHash,
        txStatus: 'confirmed',
        confirmedAt: new Date(),
      });

      // Record in word_rewards audit trail (for tokenomics stats)
      await db.insert(wordRewards).values({
        roundId,
        fid,
        rewardType: 'bonus_word',
        amount: bonusRewardAmount,
        word,
        txHash,
      });
    } catch (error) {
      console.error('[guesses] ❌ Failed to distribute $WORD:', error);

      // Record failed claim for retry
      await db.insert(bonusWordClaims).values({
        bonusWordId: bonusWord.id,
        fid,
        guessId: guessId!,
        clanktonAmount: bonusRewardAmount, // Legacy column name
        walletAddress,
        txStatus: 'failed',
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  } else {
    console.warn(`[guesses] User ${fid} has no wallet address - creating pending claim for retry`);

    // Record pending claim so admin can distribute when user connects wallet
    await db.insert(bonusWordClaims).values({
      bonusWordId: bonusWord.id,
      fid,
      guessId: guessId!,
      clanktonAmount: bonusRewardAmount, // Legacy column name
      walletAddress: null,
      txStatus: 'pending',
      errorMessage: 'User had no wallet address at time of guess',
    });
  }

  // 6. Announce the win (non-blocking)
  try {
    await announceBonusWordFound(roundId, fid, word, bonusRewardAmount);
  } catch (error) {
    console.error('[guesses] Failed to announce bonus word found:', error);
    // Continue - announcer failures should never break the game
  }

  // 7. Invalidate caches
  await Promise.all([
    invalidateRoundCaches(roundId),
    invalidateUserCaches(fid, roundId),
  ]).catch(err => {
    console.error('[Cache] Failed to invalidate after bonus word:', err);
  });

  // 8. Log analytics
  logAnalyticsEvent(AnalyticsEventTypes.GUESS_SUBMITTED, {
    userId: fid.toString(),
    roundId: roundId.toString(),
    data: {
      word,
      is_correct: false, // Not the secret word
      is_bonus_word: true,
      bonus_word_index: bonusWord.wordIndex,
      is_paid: isPaidGuess,
    },
  });

  console.log(`🎣 Bonus word win complete for FID ${fid}!`);

  // Milestone 15: Track in Superguess session if active
  if (isSuperguessFeatureEnabled()) {
    const activeSession = await getActiveSuperguess(roundId);
    if (activeSession && activeSession.fid === fid) {
      await recordSuperguessGuess(activeSession.id, roundId, word, 'bonus_word');
    }
  }

  // What the player is told must be what the transfer was funded with.
  // `bonusRewardAmount` is the exact value passed to claimBonusRewardOnChain
  // and written to the claim row; the '5000000' that used to sit here was the
  // rounds 1-33 constant, so every find since round 34 has been announced
  // about 0.7M short. The copy also stops promising delivery it cannot see:
  // without a txHash the claim is pending or failed, not in a wallet.
  const rewardLabel = formatWordAmountCompact(BigInt(bonusRewardAmount));
  return {
    status: 'bonus_word',
    word,
    rewardWei: bonusRewardAmount,
    txHash,
    message: txHash
      ? `You found a bonus word! ${rewardLabel} $WORD sent to your wallet!`
      : `You found a bonus word! ${rewardLabel} $WORD is on its way.`,
  };
}

/**
 * Submit a guess for the active round
 *
 * Core game logic:
 * 1. Normalize and validate word
 * 2. Check active round exists and is not resolved
 * 3. Check for global duplicate wrong guesses
 * 4. Compare with answer
 * 5. If correct: resolve round and return winner
 * 6. If incorrect: record guess and return user's total guess count
 *
 * @param params Guess parameters (fid, word, isPaidGuess)
 * @returns Result indicating success/failure and details
 */
export async function submitGuess(params: SubmitGuessParams): Promise<SubmitGuessResult> {
  const { fid, word: rawWord, isPaidGuess = false } = params;

  // Step 1: Normalize word
  const word = normalizeWord(rawWord);

  // Step 2: Validate format
  const formatCheck = validateWordFormat(word);
  if (!formatCheck.valid) {
    return {
      status: 'invalid_word',
      reason: formatCheck.reason!,
    };
  }

  // Step 3: Check if word is in dictionary, before touching the database.
  // Either list counts here (the current one or round 40's); step 5a checks
  // the real round's list once the round is known.
  if (!isValidGuessInAnyList(word)) {
    return {
      status: 'invalid_word',
      reason: 'not_in_dictionary',
    };
  }

  // Step 4: Get active round
  const round = await getActiveRound();
  if (!round) {
    return { status: 'round_closed' };
  }

  // Step 5: Check if round is already resolved
  if (round.resolvedAt !== null) {
    return { status: 'round_closed' };
  }

  // Step 5a: Re-check the dictionary for THIS round.
  //
  // Round 40 keeps the list it started with: a word removed in the round-41
  // cleanup still counts in it, and a word added in the cleanup does not.
  // Same response as step 3, so a refused word consumes no guess. Delete
  // this with WORD_LIST_CHANGE_ROUND once round 41 is underway.
  if (!isValidGuessForRound(word, round.id)) {
    return {
      status: 'invalid_word',
      reason: 'not_in_dictionary',
    };
  }

  // Step 5b: Superguess blocking (Milestone 15)
  if (isSuperguessFeatureEnabled()) {
    const activeSession = await getActiveSuperguess(round.id);

    if (activeSession) {
      // Block non-Superguessers
      if (activeSession.fid !== fid) {
        const guesserUsername = await getSuperguessUsername(activeSession.fid);
        return {
          status: 'superguess_blocked',
          guesserUsername,
          expiresAt: activeSession.expiresAt.toISOString(),
        };
      }

      // Complete session if all guesses used, then fall through to normal flow
      // (Superguesser can continue guessing normally with their regular daily allocation)
      if (activeSession.guessesUsed >= activeSession.guessesAllowed) {
        await completeSuperguessSession(activeSession.id, 'exhausted');
        // Fall through — session is closed, guess proceeds as normal
      }
    }
    // Note: Cooldown does NOT block regular gameplay — it only prevents
    // new Superguess purchases (enforced in /api/superguess/purchase)
  }

  // Step 6: Check global duplication (wrong guesses)
  const alreadyGuessed = await hasBeenGuessedIncorrectly(round.id, word);
  if (alreadyGuessed) {
    return {
      status: 'already_guessed_word',
      word,
    };
  }

  // Step 7: Compare with answer (case-insensitive, normalized)
  // DEV MODE OVERRIDE: In dev mode, always use the fixed solution (CRANE) as the answer
  // This ensures CRANE is always the winning word regardless of what's in the database
  let normalizedAnswer: string;
  if (isDevModeEnabled()) {
    normalizedAnswer = getDevFixedSolution(); // Returns 'CRANE' (already uppercase)
    console.log(`🎮 Dev mode: Using fixed solution "${normalizedAnswer}" for answer comparison (DB answer: "${round.answer}")`);
  } else {
    normalizedAnswer = normalizeWord(round.answer);
  }
  const isCorrect = word === normalizedAnswer;

  if (isCorrect) {
    // CORRECT GUESS - This user wins!

    // Post-Round-29 winner-eligibility check (defense-in-depth).
    //
    // Even if guess-time gates were bypassed, misconfigured, or fail-opened
    // during a Hub/RPC outage, we re-run the same checks here BEFORE locking
    // the round. Force a fresh fetch so we don't trust a stale cache when
    // a payout is on the line.
    //
    // If the would-be winner fails: record the guess with
    // is_ineligible_winner=true (audit), do NOT lock the round, do NOT pay
    // out, and return the response shape of an incorrect guess so a bot can't
    // tell from the API whether they landed the answer.
    //
    // BEHAVIORAL NOTE — round becomes unwinnable for that word.
    // To close the side channels bugbot found in this same PR
    // (wrong-guess dedup + wheel "unguessed" status revealing the answer),
    // ineligible-winner rows now appear identical to wrong guesses in
    // hasBeenGuessedIncorrectly, getWrongWordsForRound, and the wheel
    // visualization. That means once a bot lands on the answer, the global
    // dedup blocks every subsequent attempt at the same word — including
    // legitimate players. The round will not auto-resolve.
    //
    // Operators see a Sentry warning ('[Guess] Ineligible winner blocked')
    // and can audit `WHERE is_ineligible_winner = true` to detect the
    // condition, then use the kill-switch to cancel + refund + restart.
    // Auto-cancel is the right next step but is out of scope here — it
    // requires daily-guess-credit refunds on cancellation, which the
    // current refund flow doesn't cover.
    if (
      process.env.WALLET_HISTORY_GATING_ENABLED === 'true' ||
      process.env.ACCOUNT_AGE_GATING_ENABLED === 'true' ||
      process.env.WALLET_CLUSTER_GATING_ENABLED === 'true' ||
      isRewardGateEnabled()
    ) {
      const { checkWinnerEligibility } = await import('./winner-eligibility');
      const eligibility = await checkWinnerEligibility(fid, round);
      if (!eligibility.eligible) {
        // Audit row: correct word, but flagged as ineligible.
        // Wrap index-fetch + insert in a transaction so concurrent guesses
        // can't observe the same count and produce duplicate
        // guessIndexInRound values — same pattern as the wrong-guess path.
        let guessIndexInRound: number;
        await db.transaction(async (tx) => {
          guessIndexInRound = await getNextGuessIndexInRound(round.id, tx);
          await tx.insert(guesses).values({
            roundId: round.id,
            fid,
            word,
            isPaid: isPaidGuess,
            isCorrect: true,
            isIneligibleWinner: true,
            guessIndexInRound,
            createdAt: new Date(),
          });
        });

        Sentry.captureMessage('[Guess] Ineligible winner blocked', {
          level: 'warning',
          tags: { type: 'ineligible_winner' },
          extra: {
            roundId: round.id,
            fid,
            word,
            guessIndexInRound: guessIndexInRound!,
            reasons: eligibility.reasons,
          },
        });

        console.warn(
          `🚫 Ineligible winner: FID ${fid} guessed correctly in round ${round.id} but failed eligibility (${eligibility.reasons.join('; ')}). Round continues.`
        );

        // Paid guesses still consume credit on this path, so apply the same
        // prize-pool / seed / creator economics that the regular wrong-guess
        // path applies. Without this, a paid ineligible-winner guess would
        // skip the onchain prize-pool sync and create accounting drift.
        if (isPaidGuess) {
          await applyPaidGuessEconomicEffects(round.id, DAILY_LIMITS_RULES.paidGuessPackPriceEth);
        }

        logAnalyticsEvent(AnalyticsEventTypes.GUESS_SUBMITTED, {
          userId: fid.toString(),
          roundId: round.id.toString(),
          data: {
            word,
            is_correct: true, // for analytics truth
            is_ineligible_winner: true,
            guess_number: guessIndexInRound!,
            is_paid: isPaidGuess,
          },
        });

        // Invalidate caches after the insert so the user's own guess count,
        // the wheel state, and the round-level total reflect this guess.
        // wheel.ts now treats ineligible-winner rows as wrong guesses on
        // the wheel (the word will appear as "wrong" alongside every other
        // wrong guess) — never as the winnerWord. Cache must refresh so
        // the wheel actually shows the new "wrong" word.
        Promise.all([
          invalidateRoundCaches(round.id),
          invalidateTopGuessersCache(round.id),
          invalidateUserCaches(fid, round.id),
        ]).catch((err) => {
          console.error('[Cache] Failed to invalidate after ineligible-winner guess:', err);
        });

        // Track Superguess session if this FID is the active Superguesser.
        // Mirrors the wrong-guess and correct-guess paths so the session's
        // guess count and exhaustion logic stay in sync. Recorded as
        // 'incorrect' to match the shape of the response we're returning;
        // no leak there since the audit row already captures the truth.
        if (isSuperguessFeatureEnabled()) {
          const activeSession = await getActiveSuperguess(round.id);
          if (activeSession && activeSession.fid === fid) {
            await recordSuperguessGuess(activeSession.id, round.id, word, 'incorrect');
          }
        }

        // Edge-case detection: if the secret answer ALSO happens to be a
        // committed bonus or burn word (a round-generation misconfiguration
        // that should never happen, but isn't structurally prevented), the
        // dedup we just added will permanently lock that bonus/burn out for
        // the round — no eligible player can claim it because every guess
        // of the word now returns already_guessed_word. Fire a Sentry alert
        // so operators can decide whether to kill-switch the round.
        // We don't try to process the bonus/burn claim here — the would-be
        // winner is ineligible by definition, so they shouldn't receive the
        // reward, and processing-without-paying is more complexity than
        // this edge case warrants. Auto-cancel (the planned follow-up to
        // the unwinnable-round tradeoff) would also resolve this since it
        // would discard the round entirely.
        try {
          const [bonusOverlap, burnOverlap] = await Promise.all([
            checkBonusWordMatch(round.id, word),
            checkBurnWordMatch(round.id, word),
          ]);
          if (bonusOverlap || burnOverlap) {
            Sentry.captureMessage('[Guess] Answer overlaps committed bonus/burn word', {
              level: 'warning',
              tags: { type: 'answer_bonus_burn_overlap' },
              extra: {
                roundId: round.id,
                word,
                bonusWordIndex: bonusOverlap?.wordIndex ?? null,
                burnWordIndex: burnOverlap?.wordIndex ?? null,
                note: 'Round-generation misconfiguration: secret answer matches a committed bonus or burn word. The bonus/burn becomes unclaimable now that an ineligible-winner row exists. Consider kill-switching this round.',
              },
            });
          }
        } catch (overlapErr) {
          console.warn('[guesses] Bonus/burn overlap check failed for ineligible winner:', overlapErr);
        }

        // Return the same shape as an incorrect guess so a bot can't tell
        // from the API response whether they actually landed the answer.
        const totalGuesses = await getGuessCountForUserInRound(fid, round.id);
        return {
          status: 'incorrect',
          word,
          totalGuessesForUserThisRound: totalGuesses,
        };
      }
    }

    // Get user's referrer (if any) for round resolution
    let referrerFid: number | null = null;
    try {
      const userResult = await db
        .select({ referrerFid: users.referrerFid })
        .from(users)
        .where(eq(users.fid, fid))
        .limit(1);

      if (userResult.length > 0) {
        referrerFid = userResult[0].referrerFid;
      }
    } catch (error) {
      // User might not exist in users table yet (Farcaster integration comes later)
      // Continue without referrer
      console.warn(`Could not find user ${fid} for referrer lookup:`, error);
    }

    // PHASE 1: Lock the round and record the winning guess
    // This transaction MUST succeed to prevent other guesses from being accepted
    // Even if payouts fail later, the round is locked
    try {
      await db.transaction(async (tx) => {
        // Advisory lock + index allocation FIRST, rounds row FOR UPDATE
        // SECOND. That order is load-bearing, not incidental — every other
        // guess path takes the same two locks in exactly this order, and
        // taking them the other way round here deadlocked the winning guess
        // against any ordinary guess in flight. acquireWinnerRoundLocks holds
        // the full explanation; do not inline it back.
        const { round: currentRound, guessIndexInRound } = await acquireWinnerRoundLocks(round.id, tx);

        // Re-check that the round is still unresolved, now under that row lock.
        // Rolling back here costs nothing: MAX-based allocation burns no index
        // and both locks release on ROLLBACK.
        if (!currentRound || currentRound.resolvedAt !== null || currentRound.winnerFid !== null) {
          throw new Error('ROUND_ALREADY_RESOLVED');
        }

        // Insert the winning guess with index
        await tx.insert(guesses).values({
          roundId: round.id,
          fid,
          word,
          isPaid: isPaidGuess,
          isCorrect: true,
          guessIndexInRound,
          createdAt: new Date(),
        });

        // Apply economic effects for paid guesses (Milestone 3.1)
        //
        // ⚠️ MUST MOVE OUT OF THIS TRANSACTION BEFORE ANY ETH ROUND RUNS
        // AGAIN. This await is inside the transaction, but the callee runs on
        // a different pooled connection (it uses the module-level `db`, not
        // `tx`), and economics.ts updates rounds WHERE id = roundId — the very
        // row this transaction holds FOR UPDATE. UPDATE needs FOR NO KEY
        // UPDATE, which conflicts, so the callee waits on a lock held by the
        // transaction that is waiting on the callee. Only one side of that
        // cycle is a database lock waiter; the other is an application-level
        // await, so PostgreSQL's deadlock detector cannot see it and the
        // request hangs to statement timeout. Because this transaction also
        // holds the round's advisory lock, every other guess in the round
        // queues behind the hang for the life of the invocation.
        //
        // It is dormant, not fixed: economics.ts returns early for
        // prizeCurrency === 'word' before any RPC or write, and rounds 34+ are
        // $WORD. The repair is to give applyPaidGuessEconomicEffects a
        // transaction handle — `(roundId, price, tx: typeof db = db)`, then
        // `tx.update(rounds)` inside it — so it runs on THIS connection. The
        // ineligible-winner path above calls the same function OUTSIDE its
        // transaction and is the model for the alternative; that one trades
        // the atomicity of the winning guess away, which is why it was not
        // simply copied here.
        if (isPaidGuess) {
          await applyPaidGuessEconomicEffects(round.id, DAILY_LIMITS_RULES.paidGuessPackPriceEth);
        }

        // CRITICAL: Lock the round by setting winnerFid BEFORE payouts
        // This prevents any more guesses from being accepted even if payouts fail
        await tx
          .update(rounds)
          .set({
            winnerFid: fid,
            referrerFid: referrerFid || null,
          })
          .where(eq(rounds.id, round.id));

        console.log(`🔒 Round ${round.id} locked with winner FID ${fid}`);
      });

      // PHASE 2: Process payouts (can fail safely - round is already locked)
      // If this fails, use Recover Stuck Round in admin panel to retry
      try {
        await resolveRoundAndCreatePayouts(round.id, fid);
      } catch (payoutError) {
        console.error(`❌ Payout processing failed for round ${round.id}:`, payoutError);
        console.error(`⚠️  ZOMBIE ROUND: Round is locked but payouts not processed. Use Recover Stuck Round in admin panel.`);

        // CRITICAL: Report to Sentry immediately — this creates a zombie round
        // where the winner is recorded but won't receive payouts until manual recovery
        Sentry.captureException(payoutError, {
          level: 'fatal',
          tags: {
            type: 'zombie_round',
            action: 'phase2_payout_failure',
            roundId: round.id.toString(),
          },
          extra: {
            roundId: round.id,
            winnerFid: fid,
            word,
            message: 'Phase 2 failed: round has winnerFid set but no onchain resolution or payouts. Use /admin Recover Stuck Round to fix.',
          },
        });

        // Don't re-throw - the round is locked and winner recorded
        // Admin must use Recover Stuck Round to complete payouts
      }

      // Success!
      console.log(`🎉 User ${fid} won round ${round.id} with word "${word}"!`);

      // Milestone 15: Complete Superguess session on win (fire-and-forget)
      // Wrapped in its own try-catch so Superguess failures never block the win response
      if (isSuperguessFeatureEnabled()) {
        try {
          const activeSession = await getActiveSuperguess(round.id);
          if (activeSession && activeSession.fid === fid) {
            await recordSuperguessGuess(activeSession.id, round.id, word, 'correct');
            await completeSuperguessSession(activeSession.id, 'won');
            console.log(`🔴 [Superguess] Session ${activeSession.id} won!`);
          }
        } catch (sgErr) {
          console.error(`[Superguess] Failed to complete win session:`, sgErr);
        }
      }

      // CRITICAL: Invalidate all caches immediately on round transition
      // This ensures no stale data is served about the old round
      console.log(`[Cache] 🔴 ROUND WON - Invalidating all caches for round ${round.id}`);
      await invalidateOnRoundTransition(round.id);

      // Award wordmarks to winner and referrer (fire and forget)
      (async () => {
        try {
          const { awardWordmark, checkAndAwardPatron, checkAndAwardDoubleW, checkAndAwardEncyclopedic, processBakersDozenGuess } = await import('./wordmarks');

          // Award JACKPOT_WINNER to the winner
          await awardWordmark(fid, 'JACKPOT_WINNER', { roundId: round.id, word });
          console.log(`🏆 Awarded JACKPOT_WINNER wordmark to FID ${fid} for round ${round.id}`);

          // Award PATRON to the referrer (if they have one)
          if (referrerFid) {
            await checkAndAwardPatron(referrerFid, fid, round.id);
          }

          // Check for DOUBLE_W: did this winner also find any bonus/burn words in this round?
          const [bonusWordsClaimed, burnWordsFoundByWinner] = await Promise.all([
            db
              .select({ count: count() })
              .from(roundBonusWords)
              .where(
                and(
                  eq(roundBonusWords.roundId, round.id),
                  eq(roundBonusWords.claimedByFid, fid)
                )
              ),
            db
              .select({ count: count() })
              .from(roundBurnWords)
              .where(
                and(
                  eq(roundBurnWords.roundId, round.id),
                  eq(roundBurnWords.finderFid, fid)
                )
              ),
          ]);
          const bonusWordsFound = bonusWordsClaimed[0]?.count ?? 0;
          const burnWordsFound = burnWordsFoundByWinner[0]?.count ?? 0;
          if (bonusWordsFound + burnWordsFound > 0) {
            await checkAndAwardDoubleW(fid, round.id, bonusWordsFound, burnWordsFound, true);
            console.log(`✌️ Checked DOUBLE_W for winner FID ${fid}: ${bonusWordsFound} bonus + ${burnWordsFound} burn words + win in round ${round.id}`);
          }

          // Check for ENCYCLOPEDIC: has user guessed words with all 26 letters?
          await checkAndAwardEncyclopedic(fid);

          // Process Baker's Dozen progress (13 days / 13 letters)
          await processBakersDozenGuess(fid, word, undefined, round.id);
        } catch (wordmarkError) {
          // Log but don't throw - wordmark award failure shouldn't affect the game
          console.error(`[Wordmark] Failed to award wordmarks for round ${round.id}:`, wordmarkError);
        }
      })();

      // The next round does NOT auto-start here anymore. The cooldown cron
      // (/api/cron/auto-start-round) starts it ROUND_COOLDOWN_HOURS after
      // this resolution (default 6h) — the ETH era's immediate auto-start
      // rarely worked (the treasury usually failed the seed minimum), and
      // when it did there was no breathing room between rounds. A manual
      // admin Start Round still works at any time and skips the cooldown.

      // Get guess count (after insert, so totalGuesses includes this winning guess)
      const totalGuesses = await getGuessCountForUserInRound(fid, round.id);

      // Milestone 5.2: Log analytics event (non-blocking)
      logGuessEvent(isPaidGuess, fid.toString(), round.id.toString(), {
        word,
        isCorrect: true,
        isWinner: true,
      });

      // Analytics v2: Log enhanced guess event with metadata
      logAnalyticsEvent(AnalyticsEventTypes.GUESS_SUBMITTED, {
        userId: fid.toString(),
        roundId: round.id.toString(),
        data: {
          word,
          is_correct: true,
          guess_number: totalGuesses,
          letters_correct_count: 5, // All letters correct!
          is_paid: isPaidGuess,
        },
      });

      // Analytics v2: Log if this was their first guess (hole-in-one!)
      if (totalGuesses === 1) {
        logAnalyticsEvent(AnalyticsEventTypes.FIRST_GUESS_SUBMITTED, {
          userId: fid.toString(),
          roundId: round.id.toString(),
          data: {
            word,
            letters_correct: 5,
            is_correct: true,
          },
        });
        logAnalyticsEvent(AnalyticsEventTypes.FIRST_GUESS_WORD, {
          userId: fid.toString(),
          roundId: round.id.toString(),
          data: { word },
        });
      }

      // Log referral win if applicable
      if (referrerFid) {
        logReferralEvent(AnalyticsEventTypes.REFERRAL_WIN, fid.toString(), {
          referrerFid,
          roundId: round.id,
        });
      }

      // Calculate jackpot amount (80% of prize pool)
      // The winner's 80% share, formatted with the round's own unit. Built
      // here rather than in the client because the server is the only side
      // that knows which currency the round was seeded in.
      const jackpotEth = (parseFloat(round.prizePoolEth) * 0.8).toFixed(4);
      let prizeDisplay = `${jackpotEth} ETH`;
      if (round.prizeCurrency === 'word') {
        try {
          const { formatWordAmount } = await import('./word-amounts');
          const winnerShareWei = (BigInt(round.prizePoolWord ?? '0') * 8000n) / 10000n;
          prizeDisplay = `${formatWordAmount(winnerShareWei)} $WORD`;
        } catch (err) {
          console.error('[guesses] Failed to format $WORD winner share:', err);
          prizeDisplay = 'the jackpot';
        }
      }

      return {
        status: 'correct',
        word,
        roundId: round.id,
        winnerFid: fid,
        jackpotEth,
        prizeDisplay,
      };

    } catch (error: any) {
      if (error.message === 'ROUND_ALREADY_RESOLVED') {
        // Someone else won just before this user
        return { status: 'round_closed' };
      }
      throw error; // Re-throw unexpected errors
    }

  } else {
    // NOT THE SECRET WORD - Check if it's a bonus word

    // Check if this is an unclaimed bonus word
    const bonusWordMatch = await checkBonusWordMatch(round.id, word);

    // Milestone 14: Check if this is an unclaimed burn word
    const burnWordMatch = bonusWordMatch ? null : await checkBurnWordMatch(round.id, word);

    if (bonusWordMatch || burnWordMatch) {
      // Reward gate at award time, uncached: the allocation check may have
      // passed on a balance that was dumped since, and bonus/burn transfers
      // are instant and irreversible — this is the last moment to decide.
      // A withheld find marks the word claimed (global dedup kills it either
      // way), pays nothing, burns nothing, and FALLS THROUGH to the ordinary
      // wrong-guess path below, so the response is indistinguishable from a
      // plain miss — the same invariant the ineligible-winner path keeps.
      let rewardWithheld = false;
      if (isRewardGateEnabled()) {
        const { checkPlayEligibility } = await import('./reward-gate');
        const gate = await checkPlayEligibility(fid, { round, useCache: false });
        if (!gate.eligible) {
          rewardWithheld = true;
          // Guarded on "still unclaimed": the gate check above is an RPC away
          // from the match, and an eligible finder can complete a real claim
          // in that window. Without the guard this write would overwrite a
          // paid claim with a withheld mark. Zero rows updated means someone
          // else claimed first; the fall-through below is correct either way.
          if (bonusWordMatch) {
            await db
              .update(roundBonusWords)
              .set({ claimedByFid: fid, claimedAt: new Date(), rewardWithheld: true })
              .where(
                and(
                  eq(roundBonusWords.id, bonusWordMatch.id),
                  isNull(roundBonusWords.claimedByFid)
                )
              );
          } else if (burnWordMatch) {
            await db
              .update(roundBurnWords)
              .set({ finderFid: fid, foundAt: new Date(), rewardWithheld: true })
              .where(
                and(
                  eq(roundBurnWords.id, burnWordMatch.id),
                  isNull(roundBurnWords.finderFid)
                )
              );
          }
          Sentry.captureMessage('[RewardGate] Bonus/burn find withheld', {
            level: 'warning',
            tags: { type: 'reward_withheld' },
            extra: {
              roundId: round.id,
              fid,
              word,
              kind: bonusWordMatch ? 'bonus' : 'burn',
              reason: gate.reason,
            },
          });
          console.warn(
            `🚧 [RewardGate] ${bonusWordMatch ? 'Bonus' : 'Burn'} word find withheld: FID ${fid}, word "${word}", reason=${gate.reason}`
          );
        }
      }

      if (!rewardWithheld) {
        if (bonusWordMatch) {
          // 🎣 BONUS WORD FOUND!
          return await handleBonusWordWin(round.id, fid, word, bonusWordMatch, isPaidGuess);
        }
        // 🔥 BURN WORD FOUND!
        return await handleBurnWordWin(round.id, fid, word, burnWordMatch!, isPaidGuess);
      }
      // Withheld: continue into the plain incorrect-guess path.
    }

    // INCORRECT GUESS (not secret word, not bonus word, not burn word)

    // Use transaction to atomically get index and insert
    let guessIndexInRound: number;
    await db.transaction(async (tx) => {
      // Get the next guess index atomically
      guessIndexInRound = await getNextGuessIndexInRound(round.id, tx);

      // Insert the guess with index
      await tx.insert(guesses).values({
        roundId: round.id,
        fid,
        word,
        isPaid: isPaidGuess,
        isCorrect: false,
        isBonusWord: false,
        guessIndexInRound,
        createdAt: new Date(),
      });
    });

    // Milestone 15: Track Superguess guess (exhaustion handled inside recordSuperguessGuess)
    if (isSuperguessFeatureEnabled()) {
      const activeSession = await getActiveSuperguess(round.id);
      if (activeSession && activeSession.fid === fid) {
        await recordSuperguessGuess(activeSession.id, round.id, word, 'incorrect');
      }
    }

    // Milestone 9.0: Invalidate caches after wrong guess
    // This ensures the wheel shows the new wrong word and guess count updates
    // Milestone 9.2: Also invalidate user caches and top guessers
    console.log(`[Cache] Invalidating round ${round.id} caches after wrong guess`);
    Promise.all([
      invalidateRoundCaches(round.id),
      invalidateTopGuessersCache(round.id),
      invalidateUserCaches(fid, round.id),
    ]).catch((err) => {
      // Don't block the response on cache errors
      console.error('[Cache] Failed to invalidate after wrong guess:', err);
    });

    // Log Top-10 lock event if this guess triggered the lock
    if (guessIndexInRound! === TOP10_LOCK_AFTER_GUESSES) {
      console.log(`🔒 Top-10 locked at guess #${guessIndexInRound} in round ${round.id}`);
      logAnalyticsEvent(AnalyticsEventTypes.TOP10_LOCK_REACHED || 'top10_lock_reached', {
        roundId: round.id.toString(),
        data: { totalGuesses: guessIndexInRound },
      });
    }

    // Apply economic effects for paid guesses (Milestone 3.1)
    if (isPaidGuess) {
      await applyPaidGuessEconomicEffects(round.id, DAILY_LIMITS_RULES.paidGuessPackPriceEth);

      // Milestone 5.1: Check jackpot milestones after paid guess (non-blocking)
      try {
        // Get updated round with new prize pool
        const updatedRoundResult = await db
          .select()
          .from(rounds)
          .where(eq(rounds.id, round.id))
          .limit(1);

        if (updatedRoundResult.length > 0) {
          await checkAndAnnounceJackpotMilestones(updatedRoundResult[0]);
        }
      } catch (error) {
        console.error('[guesses] Failed to check jackpot milestones:', error);
        // Continue - announcer failures should never break the game
      }
    }

    // Get user's total guess count for this round
    const totalGuesses = await getGuessCountForUserInRound(fid, round.id);

    // Milestone 5.1: Check guess count milestones (non-blocking)
    try {
      // Get total guess count for the round
      const totalRoundGuessesResult = await db
        .select({ count: count() })
        .from(guesses)
        .where(eq(guesses.roundId, round.id));
      const totalRoundGuesses = totalRoundGuessesResult[0]?.count ?? 0;

      // Get round data for announcements
      const roundData = await db
        .select()
        .from(rounds)
        .where(eq(rounds.id, round.id))
        .limit(1);

      if (roundData.length > 0) {
        await checkAndAnnounceGuessMilestones(roundData[0], totalRoundGuesses);
      }
    } catch (error) {
      console.error('[guesses] Failed to check guess milestones:', error);
      // Continue - announcer failures should never break the game
    }

    console.log(`❌ User ${fid} guessed "${word}" incorrectly (${totalGuesses} total guesses)`);

    // Calculate letter matches for analytics
    const lettersCorrect = word.split('').filter((char, idx) => char === normalizedAnswer[idx]).length;

    // Milestone 5.2: Log analytics events (non-blocking)
    // Log the basic guess event
    logGuessEvent(isPaidGuess, fid.toString(), round.id.toString(), {
      word,
      isCorrect: false,
      totalGuesses,
    });

    // Analytics v2: Log enhanced guess event with metadata
    logAnalyticsEvent(AnalyticsEventTypes.GUESS_SUBMITTED, {
      userId: fid.toString(),
      roundId: round.id.toString(),
      data: {
        word,
        is_correct: false,
        guess_number: totalGuesses,
        letters_correct_count: lettersCorrect,
        is_paid: isPaidGuess,
      },
    });

    // Analytics v2: Log wrong guess event
    logAnalyticsEvent(AnalyticsEventTypes.WRONG_GUESS_SUBMITTED, {
      userId: fid.toString(),
      roundId: round.id.toString(),
      data: {
        word,
        guess_number: totalGuesses,
        letters_correct: lettersCorrect,
      },
    });

    // Analytics v2: Log first guess if this is their first
    if (totalGuesses === 1) {
      logAnalyticsEvent(AnalyticsEventTypes.FIRST_GUESS_SUBMITTED, {
        userId: fid.toString(),
        roundId: round.id.toString(),
        data: {
          word,
          letters_correct: lettersCorrect,
        },
      });
      logAnalyticsEvent(AnalyticsEventTypes.FIRST_GUESS_WORD, {
        userId: fid.toString(),
        roundId: round.id.toString(),
        data: { word },
      });
    }

    // Check for ENCYCLOPEDIC wordmark (fire-and-forget)
    // Awarded when user has guessed words starting with all 26 letters A-Z
    setTimeout(async () => {
      try {
        const { checkAndAwardEncyclopedic } = await import('./wordmarks');
        await checkAndAwardEncyclopedic(fid);
      } catch (error) {
        console.error(`[guesses] Failed to check ENCYCLOPEDIC for FID ${fid}:`, error);
      }
    }, 0);

    // Process Baker's Dozen progress (fire-and-forget)
    // Tracks first guess of each day for the 13 days / 13 letters requirement
    setTimeout(async () => {
      try {
        const { processBakersDozenGuess } = await import('./wordmarks');
        await processBakersDozenGuess(fid, word, undefined, round.id);
      } catch (error) {
        console.error(`[guesses] Failed to process Baker's Dozen for FID ${fid}:`, error);
      }
    }, 0);

    return {
      status: 'incorrect',
      word,
      totalGuessesForUserThisRound: totalGuesses,
    };
  }
}

/**
 * Did this submission change durable state?
 *
 * Drives whether the 30-second duplicate key is kept (so retries stay absorbed)
 * or released (so a retry does real work). Getting it wrong in one direction
 * pays a reward twice; in the other, it silently discards the player's guess.
 *
 * The switch is exhaustive on purpose — the `never` assignment makes adding a
 * status to SubmitGuessResult a compile error until someone classifies it,
 * rather than letting it fall into a default that may be the unsafe answer.
 */
export function guessWasRecorded(result: SubmitGuessResult): boolean {
  switch (result.status) {
    // A guess row was written. `bonus_word` and `burn_word` also moved tokens,
    // so a retry is a double-payout attempt, not merely a wasted credit.
    case 'correct':
    case 'incorrect':
    case 'bonus_word':
    case 'burn_word':
      return true;

    // Rejected before anything was written, and no credit spent. Retrying is
    // deterministic and free — `no_guesses_left_today` is the one that bites in
    // practice, since buying a pack and retyping the same word takes well under
    // 30 seconds.
    case 'round_closed':
    case 'invalid_word':
    case 'already_guessed_word':
    case 'no_guesses_left_today':
    case 'superguess_blocked':
      return false;

    // Produced by the API layer, not by submission, so they never reach here.
    case 'duplicate_ignored':
    case 'rate_limited':
      return false;

    default: {
      const unhandled: never = result;
      return Boolean(unhandled);
    }
  }
}
