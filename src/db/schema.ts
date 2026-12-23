import { pgTable, serial, varchar, integer, bigint, timestamp, boolean, jsonb, decimal, numeric, index, date, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { GameRulesConfig } from '../types';

/**
 * Game Rules Table
 * Stores different rulesets for rounds
 */
export const gameRules = pgTable('game_rules', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 100 }).notNull().unique(),
  config: jsonb('config').$type<GameRulesConfig>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/**
 * Users Table
 * Stores player information
 */
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull().unique(), // Farcaster ID
  username: varchar('username', { length: 100 }), // Farcaster username
  signerWalletAddress: varchar('signer_wallet_address', { length: 42 }), // Ethereum address
  // How this player proved who they are. 'farcaster' is every pre-Base-App row
  // and every Quick Auth sign-in; 'wallet' is a Base App player who signed a
  // SIWE message and has no Farcaster account at all. Wallet rows carry a
  // synthetic fid >= 1_000_000_000 (see WALLET_FID_MIN in src/lib/users.ts) and
  // are the ONLY rows the partial unique index on lower(signer_wallet_address)
  // constrains — existing Farcaster rows are left alone, because that column is
  // a Neynar snapshot and is not guaranteed unique across FIDs.
  identityOrigin: varchar('identity_origin', { length: 16 }).default('farcaster').notNull(),
  // Display identity for wallet-native players: their basename and, when the
  // record is set, its avatar. SEPARATE from `username`, which two live
  // consumers read as a Farcaster handle — announcer.ts prefixes it with "@"
  // unconditionally and tweet-mentions.ts matches it against Farcaster handles,
  // so a basename in that column becomes a broken mention on one network and an
  // @mention of a stranger on the other. Null display_checked_at means never
  // looked (the retry signal), distinct from looked-and-found-nothing.
  displayName: varchar('display_name', { length: 100 }),
  avatarUrl: varchar('avatar_url', { length: 500 }),
  displayCheckedAt: timestamp('display_checked_at'),
  custodyAddress: varchar('custody_address', { length: 42 }), // Farcaster custody address
  referrerFid: integer('referrer_fid'), // FK to another user's FID
  spamScore: integer('spam_score'), // Neynar spam/trust score (higher = more trustworthy)
  userScore: decimal('user_score', { precision: 5, scale: 3 }), // Neynar user quality score (0.0-1.0) - Milestone 5.3
  userScoreUpdatedAt: timestamp('user_score_updated_at'), // Last time user score was fetched - Milestone 5.3
  fidRegisteredAt: timestamp('fid_registered_at'), // Farcaster FID registration timestamp from Hub onChainEvents (immutable once set)
  fidRegisteredAtCheckedAt: timestamp('fid_registered_at_checked_at'), // Last time we attempted to resolve fid_registered_at (null = never, lets us retry)
  walletTxCount: integer('wallet_tx_count'), // eth_getTransactionCount on signer_wallet_address (Base) — outgoing tx count, monotonic
  walletTxCountCheckedAt: timestamp('wallet_tx_count_checked_at'), // Last RPC call timestamp; null = never checked
  walletFirstTxAt: timestamp('wallet_first_tx_at'), // Timestamp of the wallet's earliest tx on Base (post-Round-29 cluster gate)
  walletFirstTxCheckedAt: timestamp('wallet_first_tx_checked_at'), // Last attempt to resolve wallet_first_tx_at via Blockscout
  walletClusterSize: integer('wallet_cluster_size'), // Count of LHAW users with wallet_first_tx_at within ±1h of this user's; updated on each lazy fetch. >=5 indicates a coordinated mint batch
  // Coinbase onchain Verified Account attestation (EAS on Base). Cached because
  // the wallet-cluster gate consults it on the guess path. null = never checked.
  coinbaseAttested: boolean('coinbase_attested'),
  coinbaseAttestedCheckedAt: timestamp('coinbase_attested_checked_at'),
  // The player's real X handle, from walletlink.social. NOT the Farcaster
  // username: they are separate namespaces, and the announcer used to tweet the
  // Farcaster one, which lands on a stranger far more often than not.
  // x_checked_at null = never looked, which is the retry signal and is
  // deliberately distinct from "looked, found nothing".
  xHandle: varchar('x_handle', { length: 15 }),
  /** live | suspended | unclaimed | reassigned. Only 'live' earns an @mention. */
  xReachability: varchar('x_reachability', { length: 12 }),
  xCheckedAt: timestamp('x_checked_at'),
  xp: integer('xp').default(0).notNull(),
  // Reward gate grandfather column: the round of this user's first-ever guess.
  // Backfilled once from MIN(guesses.round_id) by the admin backfill endpoint;
  // nothing maintains it afterwards, because NULL already means exactly "not
  // grandfathered". <= 27 means pre-farm and exempt from the play bar.
  firstGuessRound: integer('first_guess_round'),
  // Reward gate entry floor: the play bar (in whole tokens) this user first
  // passed the gate at, ratcheted down whenever they later pass a cheaper
  // bar. Checks pass at min(current bar, this floor), so a price crash —
  // which raises the token bar — can never lock out a paid-up holder while
  // they keep their tokens. Selling below the floor forfeits it. NULL =
  // never passed the live check (grandfathered players don't need one).
  rewardGateBarTokens: bigint('reward_gate_bar_tokens', { mode: 'number' }),
  rewardGateQualifiedAt: timestamp('reward_gate_qualified_at'),
  hasSeenIntro: boolean('has_seen_intro').default(false).notNull(), // Milestone 4.3: First-time overlay
  hasSeenOgHunterThanks: boolean('has_seen_og_hunter_thanks').default(false).notNull(), // Post-launch OG Hunter thank-you modal
  hasSeenSuperguessAnnouncement: boolean('has_seen_superguess_announcement').default(false).notNull(), // Milestone 15: retired 2026-08-22, kept to match the live column
  hasSeenRound34Announcement: boolean('has_seen_round34_announcement').default(false).notNull(), // Round 34: $WORD-era announcement; only offered while a $WORD round is active
  hasSeenLexigotchiBeta: boolean('has_seen_lexigotchi_beta').default(false).notNull(), // 2026-11: one-time Lexigotchi beta-tester popup (migration 0034); retired 2026-12-09, kept as history
  hasSeenLexigotchiLaunch: boolean('has_seen_lexigotchi_launch').default(false).notNull(), // 2026-12: one-time Lexigotchi launch popup (migration 0035); retired 2026-12-22, kept as history
  hasSeenLexigotchiLive: boolean('has_seen_lexigotchi_live').default(false).notNull(), // 2026-12: one-time “Lexigotchi is live” popup (migration 0036)
  addedMiniAppAt: timestamp('added_mini_app_at'), // OG Hunter: When user added the mini app via SDK
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  fidIdx: index('users_fid_idx').on(table.fid),
  walletIdx: index('users_wallet_idx').on(table.signerWalletAddress),
  userScoreUpdatedAtIdx: index('users_user_score_updated_at_idx').on(table.userScoreUpdatedAt),
  fidRegisteredAtIdx: index('users_fid_registered_at_idx').on(table.fidRegisteredAt),
  walletTxCountIdx: index('users_wallet_tx_count_idx').on(table.walletTxCount),
  walletFirstTxAtIdx: index('users_wallet_first_tx_at_idx').on(table.walletFirstTxAt),
  walletClusterSizeIdx: index('users_wallet_cluster_size_idx').on(table.walletClusterSize),
}));

/**
 * Round Status Types
 * Milestone 9.5: Kill switch and dead day support
 */
/**
 * 'pending' exists for the $WORD path only: the round row is inserted first so
 * Postgres assigns the serial id that WordJackpot.startRound needs as its round
 * identifier, and only becomes 'active' once that transaction confirms. A
 * pending round is invisible to every status query in the codebase — they all
 * filter with positive equality on 'active' or 'cancelled', never a negation —
 * so it cannot accept a guess before its commitment is onchain.
 */
export type RoundStatus = 'active' | 'pending' | 'resolved' | 'cancelled';

/**
 * Rounds Table
 * Stores each game round with commit-reveal data
 */
export const rounds = pgTable('rounds', {
  id: serial('id').primaryKey(),
  rulesetId: integer('ruleset_id').notNull().references(() => gameRules.id),
  answer: varchar('answer', { length: 100 }).notNull(), // Encrypted answer (iv:tag:ciphertext) or legacy plaintext
  salt: varchar('salt', { length: 64 }).notNull(), // Random salt for hashing
  commitHash: varchar('commit_hash', { length: 64 }).notNull(), // H(salt||answer)
  bonusWordsCommitHash: varchar('bonus_words_commit_hash', { length: 64 }), // H(salt||bonus words) - Bonus Words feature
  prizePoolEth: decimal('prize_pool_eth', { precision: 20, scale: 18 }).default('0').notNull(),
  seedNextRoundEth: decimal('seed_next_round_eth', { precision: 20, scale: 18 }).default('0').notNull(),
  // $WORD economy (migration 0022). Parallel to the ETH columns above rather
  // than replacing them: numeric(20,18) maxes out at 99.99..., so a ~78M-token
  // seed cannot physically be stored there.
  prizeCurrency: varchar('prize_currency', { length: 8 }).default('eth').notNull(), // 'eth' (rounds 1-33) | 'word' (34+)
  prizePoolWord: numeric('prize_pool_word', { precision: 78, scale: 0 }).default('0').notNull(),
  seedNextRoundWord: numeric('seed_next_round_word', { precision: 78, scale: 0 }).default('0').notNull(),
  seedUsdCents: integer('seed_usd_cents'), // USD target the seed was priced at
  seedPriceE18: numeric('seed_price_e18', { precision: 78, scale: 0 }), // price snapshot at seed time
  jackpotContractAddress: varchar('jackpot_contract_address', { length: 42 }),
  winnerFid: integer('winner_fid'), // FK to users.fid
  referrerFid: integer('referrer_fid'), // FK to users.fid (winner's referrer)
  txHash: varchar('tx_hash', { length: 66 }), // Resolve round transaction hash
  startTxHash: varchar('start_tx_hash', { length: 66 }), // Start round with commitment transaction hash
  roundCommitTxHash: varchar('round_commit_tx_hash', { length: 66 }), // WordManager round commitment tx hash (all 16 word hashes)
  isDevTestRound: boolean('is_dev_test_round').default(false).notNull(), // Milestone 4.5: Mid-round test mode flag
  startedAt: timestamp('started_at').defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at'), // null until someone wins
  // Milestone 9.5: Kill switch fields
  status: varchar('status', { length: 20 }).default('active').notNull().$type<RoundStatus>(),
  cancelledAt: timestamp('cancelled_at'),
  cancelledReason: varchar('cancelled_reason', { length: 500 }),
  cancelledBy: integer('cancelled_by'), // Admin FID who triggered kill switch
  refundsStartedAt: timestamp('refunds_started_at'),
  refundsCompletedAt: timestamp('refunds_completed_at'),
}, (table) => ({
  commitHashIdx: index('rounds_commit_hash_idx').on(table.commitHash),
  winnerIdx: index('rounds_winner_fid_idx').on(table.winnerFid),
  statusIdx: index('rounds_status_idx').on(table.status),
}));

/**
 * Guesses Table
 * Stores all player guesses
 */
export const guesses = pgTable('guesses', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  fid: integer('fid').notNull(), // FK to users.fid
  word: varchar('word', { length: 5 }).notNull(),
  isPaid: boolean('is_paid').default(false).notNull(),
  isCorrect: boolean('is_correct').default(false).notNull(), // True if this guess won the round
  isBonusWord: boolean('is_bonus_word').default(false).notNull(), // True if this guess was a bonus word (still counts as incorrect)
  isBurnWord: boolean('is_burn_word').default(false).notNull(), // Milestone 14: True if this guess was a burn word
  isIneligibleWinner: boolean('is_ineligible_winner').default(false).notNull(), // Correct guess that failed winner-eligibility (post-Round-29 anti-bot defense). Recorded for audit but does NOT lock the round; word is NOT exposed via the wrong-word wheel.
  guessIndexInRound: integer('guess_index_in_round'), // 1-based index within round (Milestone 7.x: Top-10 lock)
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundFidIdx: index('guesses_round_fid_idx').on(table.roundId, table.fid),
  roundWordIdx: index('guesses_round_word_idx').on(table.roundId, table.word),
  createdAtIdx: index('guesses_created_at_idx').on(table.createdAt),
  isCorrectIdx: index('guesses_is_correct_idx').on(table.isCorrect),
  guessIndexIdx: index('guesses_round_guess_index_idx').on(table.roundId, table.guessIndexInRound),
}));

export type GameRulesRow = typeof gameRules.$inferSelect;
export type GameRulesInsert = typeof gameRules.$inferInsert;

export type UserRow = typeof users.$inferSelect;
export type UserInsert = typeof users.$inferInsert;

export type RoundRow = typeof rounds.$inferSelect;
export type RoundInsert = typeof rounds.$inferInsert;

export type GuessRow = typeof guesses.$inferSelect;
export type GuessInsert = typeof guesses.$inferInsert;

/**
 * Daily Guess State Table
 * Tracks per-user, per-day guess allocations and usage
 * Milestone 2.2: Daily & bonus mechanics
 * Milestone 4.14: Wheel start position per user per day
 */
export const dailyGuessState = pgTable('daily_guess_state', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull(), // FK to users.fid
  date: date('date').notNull(), // UTC date (YYYY-MM-DD)

  // Free guess allocations for this day
  freeAllocatedBase: integer('free_allocated_base').default(0).notNull(), // Base free guesses (usually 1)
  freeAllocatedClankton: integer('free_allocated_clankton').default(0).notNull(), // $WORD holder bonus (0 or 3) — legacy column name, was CLANKTON
  freeAllocatedShareBonus: integer('free_allocated_share_bonus').default(0).notNull(), // Share bonus (0 or 1)
  freeUsed: integer('free_used').default(0).notNull(), // How many free guesses consumed

  // Paid guess state for this day
  paidGuessCredits: integer('paid_guess_credits').default(0).notNull(), // Remaining paid guesses
  paidPacksPurchased: integer('paid_packs_purchased').default(0).notNull(), // How many packs bought today
  packPurchaseRoundId: integer('pack_purchase_round_id'), // Round ID when packs were purchased (resets volume tier on new round)

  // Share bonus tracking
  hasSharedToday: boolean('has_shared_today').default(false).notNull(), // Once share detected, set true

  // Wheel start position (Milestone 4.14)
  wheelStartIndex: integer('wheel_start_index'), // Random start index for wheel scroll position
  wheelRoundId: integer('wheel_round_id'), // Round ID this wheel position was generated for (optional)

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  // Unique constraint: one row per user per day
  fidDateUnique: unique('daily_guess_state_fid_date_unique').on(table.fid, table.date),
  // Index for lookups
  fidDateIdx: index('daily_guess_state_fid_date_idx').on(table.fid, table.date),
}));

export type DailyGuessStateRow = typeof dailyGuessState.$inferSelect;
export type DailyGuessStateInsert = typeof dailyGuessState.$inferInsert;

/**
 * Round Seed Words Table
 * Stores seed words (cosmetic "fake guesses") for each round's wheel
 * Milestone 2.3: Wheel visual state
 */
export const roundSeedWords = pgTable('round_seed_words', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  word: varchar('word', { length: 5 }).notNull(), // Uppercase 5-letter seed word
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  // Unique constraint: one occurrence of each seed word per round
  roundWordUnique: unique('round_seed_words_round_word_unique').on(table.roundId, table.word),
  // Index for lookups by round
  roundIdx: index('round_seed_words_round_idx').on(table.roundId),
}));

export type RoundSeedWordRow = typeof roundSeedWords.$inferSelect;
export type RoundSeedWordInsert = typeof roundSeedWords.$inferInsert;

/**
 * System State Table
 * Stores singleton system-wide state (creator balance, etc.)
 * Milestone 3.1: Jackpot + split logic
 */
export const systemState = pgTable('system_state', {
  id: serial('id').primaryKey(),
  creatorBalanceEth: decimal('creator_balance_eth', { precision: 20, scale: 18 }).default('0').notNull(),
  creatorBalanceWord: numeric('creator_balance_word', { precision: 78, scale: 0 }).default('0').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export type SystemStateRow = typeof systemState.$inferSelect;
export type SystemStateInsert = typeof systemState.$inferInsert;

/**
 * Round Payouts Table
 * Stores payouts for each round (winner, referrer, top 10 guessers)
 * Milestone 3.1: Jackpot + split logic
 * Milestone 4.9: fid is now nullable for seed and creator payouts
 */
export const roundPayouts = pgTable('round_payouts', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  fid: integer('fid'), // FK to users.fid - recipient of payout (null for seed/creator)
  walletAddress: varchar('wallet_address', { length: 66 }), // Resolved wallet address at time of payout (for audit trail)
  amountEth: decimal('amount_eth', { precision: 20, scale: 18 }), // nullable since 0022 — a $WORD payout has no ETH amount
  amountWord: varchar('amount_word', { length: 78 }), // Milestone 14: $WORD token amount (nullable, for top10_word payouts)
  currency: varchar('currency', { length: 8 }).default('eth').notNull(),
  role: varchar('role', { length: 50 }).notNull(), // 'winner', 'referrer', 'top_guesser', 'seed', 'creator', 'top10_word'
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundIdx: index('round_payouts_round_idx').on(table.roundId),
  fidIdx: index('round_payouts_fid_idx').on(table.fid),
}));

export type RoundPayoutRow = typeof roundPayouts.$inferSelect;
export type RoundPayoutInsert = typeof roundPayouts.$inferInsert;

/**
 * Announcer Events Table
 * Stores Farcaster announcements to avoid duplicate posts
 * Milestone 5.1: Farcaster announcer bot
 */
export const announcerEvents = pgTable('announcer_events', {
  id: serial('id').primaryKey(),
  eventType: varchar('event_type', { length: 50 }).notNull(), // 'round_started', 'round_resolved', 'jackpot_milestone', etc.
  roundId: integer('round_id').notNull().references(() => rounds.id),
  milestoneKey: varchar('milestone_key', { length: 100 }).notNull().default('default'), // 'default', 'jackpot_0.25', 'guesses_1000', etc.
  payload: jsonb('payload').notNull(), // snapshot of values used for the cast
  castHash: varchar('cast_hash', { length: 100 }), // Farcaster cast hash once posted
  createdAt: timestamp('created_at').defaultNow().notNull(),
  postedAt: timestamp('posted_at'),
}, (table) => ({
  // Unique constraint: one event type per round per milestone
  eventTypeRoundMilestoneUnique: unique('announcer_events_event_type_round_milestone_unique').on(
    table.eventType,
    table.roundId,
    table.milestoneKey
  ),
  // Index for lookups by round
  roundIdx: index('announcer_events_round_idx').on(table.roundId),
  // Index for pending posts (where castHash is null)
  pendingIdx: index('announcer_events_pending_idx').on(table.castHash),
}));

export type AnnouncerEventRow = typeof announcerEvents.$inferSelect;
export type AnnouncerEventInsert = typeof announcerEvents.$inferInsert;

/**
 * Analytics Events Table
 * Tracks all logged events in a single fact table
 * Milestone 5.2: Analytics system
 */
export const analyticsEvents = pgTable('analytics_events', {
  id: serial('id').primaryKey(),
  eventType: varchar('event_type', { length: 100 }).notNull(),
  userId: varchar('user_id', { length: 100 }), // FID as string for flexibility
  roundId: varchar('round_id', { length: 100 }),
  data: jsonb('data'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  eventTypeIdx: index('analytics_event_type_idx').on(table.eventType),
  userIdIdx: index('analytics_user_id_idx').on(table.userId),
  roundIdIdx: index('analytics_round_id_idx').on(table.roundId),
  createdAtIdx: index('analytics_created_at_idx').on(table.createdAt),
}));

export type AnalyticsEventRow = typeof analyticsEvents.$inferSelect;
export type AnalyticsEventInsert = typeof analyticsEvents.$inferInsert;

/**
 * Round Archive Table
 * Stores historical round data for the archive feature
 * Milestone 5.4: Round archive
 */
export const roundArchive = pgTable('round_archive', {
  id: serial('id').primaryKey(),
  roundNumber: integer('round_number').notNull().unique(), // Maps to rounds.id
  targetWord: varchar('target_word', { length: 100 }).notNull(), // Plaintext answer (revealed after round ends)
  seedEth: decimal('seed_eth', { precision: 20, scale: 18 }), // nullable since 0022 — $WORD rounds use seed_word
  finalJackpotEth: decimal('final_jackpot_eth', { precision: 20, scale: 18 }),
  currency: varchar('currency', { length: 8 }).default('eth').notNull(),
  seedWord: numeric('seed_word', { precision: 78, scale: 0 }),
  finalJackpotWord: numeric('final_jackpot_word', { precision: 78, scale: 0 }),
  seedUsdCents: integer('seed_usd_cents'),
  finalJackpotUsdCents: integer('final_jackpot_usd_cents'), // snapshot: never re-price history
  totalGuesses: integer('total_guesses').notNull(),
  uniquePlayers: integer('unique_players').notNull(),
  winnerFid: integer('winner_fid'), // FK to users.fid - nullable if round has no winner
  winnerCastHash: varchar('winner_cast_hash', { length: 100 }), // Farcaster announcement cast hash
  winnerGuessNumber: integer('winner_guess_number'), // Which guess # won the round
  startTime: timestamp('start_time').notNull(),
  endTime: timestamp('end_time').notNull(),
  referrerFid: integer('referrer_fid'), // FK to users.fid (winner's referrer)
  payoutsJson: jsonb('payouts_json').$type<RoundArchivePayouts>().notNull(),
  salt: varchar('salt', { length: 64 }).notNull(), // For verification
  clanktonBonusCount: integer('clankton_bonus_count').notNull().default(0), // Users who got $WORD bonus this round — legacy column name, was CLANKTON
  referralBonusCount: integer('referral_bonus_count').notNull().default(0), // Referral signups this round
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundNumberIdx: index('index_round_archive_on_round_number').on(table.roundNumber),
  winnerFidIdx: index('round_archive_winner_fid_idx').on(table.winnerFid),
  startTimeIdx: index('round_archive_start_time_idx').on(table.startTime),
}));

/**
 * Payout structure for round archive
 */
/**
 * Archived payout breakdown.
 *
 * amountEth is kept on every entry for rounds 1-33 and for anything reading the
 * archive that predates the $WORD economy. amountWord is populated instead on a
 * round 34+ archive, where round_payouts.amount_eth is NULL — writing
 * parseFloat(null) into these produced "NaN" in a permanent record.
 */
export interface RoundArchivePayouts {
  winner?: { fid: number; amountEth: string; amountWord?: string };
  referrer?: { fid: number; amountEth: string; amountWord?: string };
  topGuessers: Array<{ fid: number; amountEth: string; amountWord?: string; rank: number }>;
  seed?: { amountEth: string; amountWord?: string };
  creator?: { amountEth: string; amountWord?: string };
  bonusWordWinners?: Array<{
    fid: number;
    word: string;
    wordIndex: number;
    clanktonAmount: string; // legacy field name, was CLANKTON, now $WORD
    txHash?: string;
  }>;
  // Milestone 15: Superguess data
  superguess?: {
    buyerFid: number;
    tier: string;
    outcome: string; // 'won' | 'exhausted' | 'expired' | 'cancelled'
    guessesUsed: number;
    /** 'eth' from the currency switch onward; 'word' on archived earlier rounds. */
    currency?: string;
    /** Null on an ETH purchase — carried so the two are never confused. */
    wordAmountPaid: string | null;
    ethAmountPaid?: string | null;
    usdEquivalent: string;
  };
}

export type RoundArchiveRow = typeof roundArchive.$inferSelect;
export type RoundArchiveInsert = typeof roundArchive.$inferInsert;

/**
 * Round Archive Errors Table
 * Stores anomalies and errors encountered during archiving
 * Milestone 5.4: Error handling
 */
export const roundArchiveErrors = pgTable('round_archive_errors', {
  id: serial('id').primaryKey(),
  roundNumber: integer('round_number').notNull(), // The round that had an error
  errorType: varchar('error_type', { length: 100 }).notNull(), // 'missing_winner', 'payout_mismatch', 'data_inconsistency', etc.
  errorMessage: varchar('error_message', { length: 1000 }).notNull(),
  errorData: jsonb('error_data'), // Additional context about the error
  resolved: boolean('resolved').default(false).notNull(),
  resolvedAt: timestamp('resolved_at'),
  resolvedBy: integer('resolved_by'), // Admin FID who resolved it
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundNumberIdx: index('round_archive_errors_round_number_idx').on(table.roundNumber),
  unresolvedIdx: index('round_archive_errors_unresolved_idx').on(table.resolved),
}));

export type RoundArchiveErrorRow = typeof roundArchiveErrors.$inferSelect;
export type RoundArchiveErrorInsert = typeof roundArchiveErrors.$inferInsert;

/**
 * XP Events Table
 * Milestone 6.7: Event-sourced XP tracking system
 *
 * Stores all XP-earning events for future-proof progression tracking.
 * Total XP is computed by summing xp_amount for a given FID.
 */
export const xpEvents = pgTable('xp_events', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull(), // FK to users.fid
  roundId: integer('round_id'), // Nullable - some XP events aren't round-specific
  eventType: varchar('event_type', { length: 50 }).notNull(), // XP event type
  xpAmount: integer('xp_amount').notNull(), // Positive integer, can be 0 for tracked-only events
  metadata: jsonb('metadata').$type<Record<string, unknown>>(), // Optional context data
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  fidCreatedAtIdx: index('xp_events_fid_created_at_idx').on(table.fid, table.createdAt),
  roundIdIdx: index('xp_events_round_id_idx').on(table.roundId),
  eventTypeIdx: index('xp_events_event_type_idx').on(table.eventType),
}));

export type XpEventRow = typeof xpEvents.$inferSelect;
export type XpEventInsert = typeof xpEvents.$inferInsert;

/**
 * Pack Purchases Table
 * Milestone 9.5: Track individual pack purchases for refund support
 */
export const packPurchases = pgTable('pack_purchases', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  fid: integer('fid').notNull(),
  packCount: integer('pack_count').default(1).notNull(),
  wordCredited: numeric('word_credited', { precision: 78, scale: 0 }), // $WORD credited to the pool for this purchase (0022)
  salesContractAddress: varchar('sales_contract_address', { length: 42 }),
  totalPriceEth: decimal('total_price_eth', { precision: 20, scale: 18 }).notNull(),
  totalPriceWei: varchar('total_price_wei', { length: 78 }).notNull(),
  pricingPhase: varchar('pricing_phase', { length: 20 }).notNull(), // 'BASE', 'LATE_1', 'LATE_2'
  totalGuessesAtPurchase: integer('total_guesses_at_purchase').notNull(),
  // Milestone 6.4: Onchain transaction verification
  txHash: varchar('tx_hash', { length: 66 }), // Onchain transaction hash
  // Which PacksPurchased event within that transaction this row credits.
  //
  // A transaction hash alone stopped being a unique key the moment gas
  // sponsorship became possible: an ERC-4337 bundler batches user operations
  // from different accounts into ONE transaction, so two players who buy at the
  // same moment share a hash and have one event each. Keyed on the hash alone,
  // the first to submit was credited and the second rejected as a duplicate
  // after paying.
  //
  // NULL means a row written before this existed, when a transaction carried
  // exactly one purchase. See the two unique indexes below.
  logIndex: integer('log_index'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundIdx: index('pack_purchases_round_idx').on(table.roundId),
  fidIdx: index('pack_purchases_fid_idx').on(table.fid),
  createdAtIdx: index('pack_purchases_created_at_idx').on(table.createdAt),
  txHashIdx: index('pack_purchases_tx_hash_idx').on(table.txHash),
  // One credit per event.
  txHashLogIndexUnique: unique('pack_purchases_tx_hash_log_index_unique').on(
    table.txHash,
    table.logIndex
  ),
  // Legacy rows carry a NULL log index, and Postgres treats NULLs as distinct,
  // so the constraint above would let the same old transaction be claimed
  // again. This keeps the original "one credit per transaction" rule for them.
  legacyTxHashUnique: uniqueIndex('pack_purchases_legacy_tx_hash_unique')
    .on(table.txHash)
    .where(sql`log_index IS NULL`),
}));

export type PackPurchaseRow = typeof packPurchases.$inferSelect;
export type PackPurchaseInsert = typeof packPurchases.$inferInsert;

/**
 * Refund Status Types
 * Milestone 9.5: Kill switch refund tracking
 */
export type RefundStatus = 'pending' | 'processing' | 'sent' | 'failed';

/**
 * Refunds Table
 * Milestone 9.5: Track refunds for cancelled rounds
 */
export const refunds = pgTable('refunds', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  fid: integer('fid').notNull(),
  amountEth: decimal('amount_eth', { precision: 20, scale: 18 }).notNull(),
  amountWei: varchar('amount_wei', { length: 78 }).notNull(),
  status: varchar('status', { length: 20 }).default('pending').notNull().$type<RefundStatus>(),
  purchaseIds: integer('purchase_ids').array().notNull(), // Array of pack_purchases.id

  // Transaction tracking
  refundTxHash: varchar('refund_tx_hash', { length: 66 }),
  sentAt: timestamp('sent_at'),
  errorMessage: varchar('error_message', { length: 1000 }),
  retryCount: integer('retry_count').default(0).notNull(),

  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  roundIdx: index('refunds_round_idx').on(table.roundId),
  fidIdx: index('refunds_fid_idx').on(table.fid),
  statusIdx: index('refunds_status_idx').on(table.status),
  roundFidUnique: unique('refunds_round_fid_unique').on(table.roundId, table.fid),
}));

export type RefundRow = typeof refunds.$inferSelect;
export type RefundInsert = typeof refunds.$inferInsert;

/**
 * Operational Event Types
 * Milestone 9.5: Audit logging for operational actions
 */
export type OperationalEventType =
  | 'kill_switch_enabled'
  | 'kill_switch_disabled'
  | 'dead_day_enabled'
  | 'dead_day_disabled'
  | 'refunds_started'
  | 'refunds_completed'
  | 'round_cancelled'
  | 'game_resumed'
  | 'airdrop';

/**
 * Operational Events Table
 * Milestone 9.5: Audit log for kill switch and dead day actions
 */
export const operationalEvents = pgTable('operational_events', {
  id: serial('id').primaryKey(),
  eventType: varchar('event_type', { length: 50 }).notNull().$type<OperationalEventType>(),
  roundId: integer('round_id').references(() => rounds.id),
  triggeredBy: integer('triggered_by').notNull(), // Admin FID
  reason: varchar('reason', { length: 500 }),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  eventTypeIdx: index('operational_events_type_idx').on(table.eventType),
  createdAtIdx: index('operational_events_created_at_idx').on(table.createdAt),
}));

export type OperationalEventRow = typeof operationalEvents.$inferSelect;
export type OperationalEventInsert = typeof operationalEvents.$inferInsert;

/**
 * Round Economics Config Snapshots Table
 * Stores the economics configuration active for each round
 * Milestone 9.6: Economics dashboard improvements
 */
export interface RoundEconomicsConfigData {
  // Top-10 cutoff threshold
  top10CutoffGuesses: number;

  // Pricing phase thresholds and prices
  pricing: {
    basePrice: string; // ETH
    priceRampStart: number; // guesses
    priceStepGuesses: number;
    priceStepIncrease: string; // ETH
    maxPrice: string; // ETH
  };

  // Pool split parameters
  poolSplit: {
    winnerPct: number;
    top10Pct: number;
    referrerPct: number;
    seedPct: number;
    creatorPct: number;
    // Fallback when no referrer
    fallbackTop10Pct: number;
    fallbackSeedPct: number;
  };
}

export const roundEconomicsConfig = pgTable('round_economics_config', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id).unique(),
  config: jsonb('config').$type<RoundEconomicsConfigData>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundIdx: index('round_economics_config_round_idx').on(table.roundId),
}));

export type RoundEconomicsConfigRow = typeof roundEconomicsConfig.$inferSelect;
export type RoundEconomicsConfigInsert = typeof roundEconomicsConfig.$inferInsert;

/**
 * Admin Wallet Actions Table
 * Tracks all wallet-related admin actions for audit trail
 */
export type AdminWalletActionType =
  | 'prize_pool_injection'
  | 'creator_pool_withdrawal'
  | 'refund_batch'
  | 'operator_funding'
  | 'streaming_activation';

export const adminWalletActions = pgTable('admin_wallet_actions', {
  id: serial('id').primaryKey(),
  actionType: varchar('action_type', { length: 50 }).notNull().$type<AdminWalletActionType>(),
  amountEth: varchar('amount_eth', { length: 50 }).notNull(),
  amountWei: varchar('amount_wei', { length: 78 }).notNull(),
  currency: varchar('currency', { length: 8 }).default('eth').notNull(),
  amountWord: numeric('amount_word', { precision: 78, scale: 0 }),
  fromAddress: varchar('from_address', { length: 42 }).notNull(),
  toAddress: varchar('to_address', { length: 42 }).notNull(),
  txHash: varchar('tx_hash', { length: 66 }),
  status: varchar('status', { length: 20 }).notNull().default('pending').$type<'pending' | 'confirmed' | 'failed'>(),
  initiatedByFid: integer('initiated_by_fid').notNull(),
  initiatedByAddress: varchar('initiated_by_address', { length: 42 }).notNull(),
  note: varchar('note', { length: 500 }),
  metadata: jsonb('metadata').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  confirmedAt: timestamp('confirmed_at'),
}, (table) => ({
  actionTypeIdx: index('admin_wallet_actions_type_idx').on(table.actionType),
  createdAtIdx: index('admin_wallet_actions_created_at_idx').on(table.createdAt),
  initiatedByIdx: index('admin_wallet_actions_initiated_by_idx').on(table.initiatedByFid),
}));

export type AdminWalletActionRow = typeof adminWalletActions.$inferSelect;
export type AdminWalletActionInsert = typeof adminWalletActions.$inferInsert;

/**
 * Wordmark Types (formerly "Badge Types")
 * Wordmarks are permanent achievements earned by playing
 * Note: Database column remains 'badge_type' for backwards compatibility
 */
export type WordmarkType = 'OG_HUNTER' | 'BONUS_WORD_FINDER' | 'JACKPOT_WINNER' | 'DOUBLE_W' | 'PATRON' | 'QUICKDRAW' | 'ENCYCLOPEDIC' | 'BAKERS_DOZEN' | 'BURN_WORD_FINDER' | 'SHOWSTOPPER' | 'EARLY_ADOPTER' | 'TRAILBLAZER';

// Alias for backwards compatibility with existing code
export type BadgeType = WordmarkType;

/**
 * User Wordmarks Table (table name 'user_badges' kept for backwards compatibility)
 * Stores permanent achievements (Wordmarks) earned by players
 */
/**
 * Addresses a player has PROVEN they control, beyond the one Neynar knows.
 *
 * A Base Account is a different wallet from the Neynar-verified EOA in
 * users.signer_wallet_address, so a returning Farcaster player opening the game
 * in Base App matched nothing and became a brand-new account — losing
 * grandfathering, their Early Adopter Wordmark, XP and history. This table is
 * how the two are tied together.
 *
 * The unique index is on the ADDRESS ALONE, not (fid, address): an address may
 * vouch for exactly one player, or linking becomes a way to attach one wallet
 * to several accounts and multiply the daily allocation the reward gate's
 * one-wallet-one-fid rule exists to bound.
 *
 * Deliberately NOT users.signer_wallet_address, which is the payout address and
 * a Neynar snapshot. This answers a different question and must never quietly
 * redirect anybody's winnings.
 */
export const userAddresses = pgTable('user_addresses', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull(),
  address: varchar('address', { length: 42 }).notNull(),
  /** 'link_code' is the two-session handshake: Quick Auth issues, SIWE redeems. */
  linkedVia: varchar('linked_via', { length: 16 }).default('link_code').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  fidIdx: index('user_addresses_fid_idx').on(table.fid),
  // DECLARED HERE, not only in the migration. drizzle-kit push builds from
  // this file, so an index that exists only in SQL is one push --force can
  // drop — and the memory of that trap is why 0031's sequence and partial
  // index had to be applied separately in CI. Without this index
  // onConflictDoNothing never conflicts, so one wallet could attach to several
  // accounts and multiply the daily allocation the link flow exists to bound.
  // (Bugbot, PR #294.)
  addressUnique: uniqueIndex('user_addresses_address_unique').on(
    sql`lower(${table.address})`
  ),
}));

export type UserAddressRow = typeof userAddresses.$inferSelect;

export const userBadges = pgTable('user_badges', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull(),
  badgeType: varchar('badge_type', { length: 50 }).notNull().$type<WordmarkType>(), // Column name kept for backwards compatibility
  metadata: jsonb('metadata').$type<Record<string, unknown>>(), // roundId, word, etc.
  awardedAt: timestamp('awarded_at').defaultNow().notNull(),
}, (table) => ({
  fidBadgeUnique: unique('user_badges_fid_badge_unique').on(table.fid, table.badgeType),
  fidIdx: index('user_badges_fid_idx').on(table.fid),
  badgeTypeIdx: index('user_badges_badge_type_idx').on(table.badgeType),
}));

export type UserBadgeRow = typeof userBadges.$inferSelect;
export type UserBadgeInsert = typeof userBadges.$inferInsert;

/**
 * Baker's Dozen Progress Table
 * Tracks progress toward the Baker's Dozen wordmark
 * Requirement: Guess words starting with 13 different letters across 13 different days
 *
 * Storage:
 * - letterMask: 26-bit bitmask where bit N = 1 if letter (A=0, B=1, ..., Z=25) has been earned
 * - distinctDays: Count of distinct days with valid guesses (max useful = 13)
 * - lastDayKey: Day key of the last processed first-guess-of-day (to prevent double-counting)
 *
 * Day boundary matches app-wide reset: 11:00 UTC
 * dayKey = floor((timestamp - 11*3600) / 86400)
 */
export const bakersDozenProgress = pgTable('bakers_dozen_progress', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull().unique(),
  letterMask: integer('letter_mask').default(0).notNull(), // 26-bit mask for letters A-Z
  distinctDays: integer('distinct_days').default(0).notNull(), // Count of days with first-guess
  lastDayKey: integer('last_day_key'), // Day key of last processed first-guess
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  fidIdx: index('bakers_dozen_progress_fid_idx').on(table.fid),
}));

export type BakersDozenProgressRow = typeof bakersDozenProgress.$inferSelect;
export type BakersDozenProgressInsert = typeof bakersDozenProgress.$inferInsert;

/**
 * OG Hunter Cast Proofs Table
 * OG Hunter Campaign: Stores verified cast share proofs
 */
export const ogHunterCastProofs = pgTable('og_hunter_cast_proofs', {
  id: serial('id').primaryKey(),
  fid: integer('fid').notNull().unique(), // One proof per user
  castHash: varchar('cast_hash', { length: 100 }).notNull(),
  castUrl: varchar('cast_url', { length: 500 }),
  castText: varchar('cast_text', { length: 1000 }),
  verifiedAt: timestamp('verified_at').defaultNow().notNull(),
}, (table) => ({
  fidIdx: index('og_hunter_cast_proofs_fid_idx').on(table.fid),
  castHashIdx: index('og_hunter_cast_proofs_cast_hash_idx').on(table.castHash),
}));

export type OgHunterCastProofRow = typeof ogHunterCastProofs.$inferSelect;
export type OgHunterCastProofInsert = typeof ogHunterCastProofs.$inferInsert;

/**
 * Round Bonus Words Table
 * Bonus Words Feature: Stores the 10 bonus words per round
 */
export const roundBonusWords = pgTable('round_bonus_words', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  wordIndex: integer('word_index').notNull(), // 0-9 position
  word: varchar('word', { length: 100 }).notNull(), // Encrypted same as secret word (iv:tag:ciphertext)
  salt: varchar('salt', { length: 64 }).notNull(), // Individual salt for verification
  claimedByFid: integer('claimed_by_fid'), // FK to users.fid (null if unclaimed)
  claimedAt: timestamp('claimed_at'),
  txHash: varchar('tx_hash', { length: 66 }), // $WORD transfer tx hash (was CLANKTON)
  // Reward gate: found by an account that failed the play bar at award time.
  // The word is claimed (dedup kills it either way) but no $WORD moved.
  // Finder displays exclude withheld rows; this flag is the audit trail.
  rewardWithheld: boolean('reward_withheld').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundWordIndexUnique: unique('round_bonus_words_round_word_index_unique').on(table.roundId, table.wordIndex),
  roundWordUnique: unique('round_bonus_words_round_word_unique').on(table.roundId, table.word),
  roundIdx: index('round_bonus_words_round_idx').on(table.roundId),
  claimedIdx: index('round_bonus_words_claimed_idx').on(table.claimedByFid),
}));

export type RoundBonusWordRow = typeof roundBonusWords.$inferSelect;
export type RoundBonusWordInsert = typeof roundBonusWords.$inferInsert;

/**
 * Bonus Word Claim Status Types
 */
export type BonusWordClaimStatus = 'pending' | 'confirmed' | 'failed';

/**
 * Bonus Word Claims Table
 * Bonus Words Feature: Detailed claim records with transaction tracking
 */
export const bonusWordClaims = pgTable('bonus_word_claims', {
  id: serial('id').primaryKey(),
  bonusWordId: integer('bonus_word_id').notNull().references(() => roundBonusWords.id),
  fid: integer('fid').notNull(), // FK to users.fid
  guessId: integer('guess_id').notNull().references(() => guesses.id),
  clanktonAmount: varchar('clankton_amount', { length: 78 }).notNull(), // '5000000000000000000000000' (5M * 10^18) — legacy column name, was CLANKTON, now $WORD
  walletAddress: varchar('wallet_address', { length: 42 }).notNull(),
  txHash: varchar('tx_hash', { length: 66 }),
  txStatus: varchar('tx_status', { length: 20 }).default('pending').notNull().$type<BonusWordClaimStatus>(),
  claimedAt: timestamp('claimed_at').defaultNow().notNull(),
  confirmedAt: timestamp('confirmed_at'),
  errorMessage: varchar('error_message', { length: 1000 }),
  retryCount: integer('retry_count').default(0).notNull(),
}, (table) => ({
  bonusWordIdUnique: unique('bonus_word_claims_bonus_word_id_unique').on(table.bonusWordId),
  fidIdx: index('bonus_word_claims_fid_idx').on(table.fid),
  txStatusIdx: index('bonus_word_claims_tx_status_idx').on(table.txStatus),
}));

export type BonusWordClaimRow = typeof bonusWordClaims.$inferSelect;
export type BonusWordClaimInsert = typeof bonusWordClaims.$inferInsert;

/**
 * Round Burn Words Table
 * Milestone 14: Stores the 5 burn words per round
 * Discovery permanently destroys $WORD supply
 */
export const roundBurnWords = pgTable('round_burn_words', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  wordIndex: integer('word_index').notNull(), // 0-4 position
  word: varchar('word', { length: 100 }).notNull(), // Encrypted same as bonus words (iv:tag:ciphertext)
  salt: varchar('salt', { length: 64 }).notNull(), // Individual salt for verification
  burnAmount: varchar('burn_amount', { length: 78 }).notNull(), // Amount burned in wei (5M * 10^18)
  finderFid: integer('finder_fid'), // FK to users.fid (null if unclaimed)
  foundAt: timestamp('found_at'),
  txHash: varchar('tx_hash', { length: 66 }), // Burn transaction hash
  // Reward gate: found by an account that failed the play bar at award time.
  // The word is marked found (dedup kills it either way) but nothing burned.
  rewardWithheld: boolean('reward_withheld').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundWordIndexUnique: unique('round_burn_words_round_word_index_unique').on(table.roundId, table.wordIndex),
  roundWordUnique: unique('round_burn_words_round_word_unique').on(table.roundId, table.word),
  roundIdx: index('round_burn_words_round_idx').on(table.roundId),
  finderIdx: index('round_burn_words_finder_idx').on(table.finderFid),
}));

export type RoundBurnWordRow = typeof roundBurnWords.$inferSelect;
export type RoundBurnWordInsert = typeof roundBurnWords.$inferInsert;

/**
 * Reward Gate Claims Table
 *
 * One wallet vouches for at most one FID per game-day. Nothing else in the
 * schema constrains wallet↔fid (users.fid is unique, the wallet column is
 * not), so without this row a single funded wallet could clear the play bar
 * for a thousand accounts. UNIQUE(date, wallet) is the defense; fid records
 * who claimed the wallet, for audit.
 */
export const rewardGateClaims = pgTable('reward_gate_claims', {
  id: serial('id').primaryKey(),
  date: date('date').notNull(), // Game-day (11:00 UTC boundary), same key as daily_guess_state
  wallet: varchar('wallet', { length: 42 }).notNull(),
  fid: integer('fid').notNull(),
  // Whatever round the FIRST check of this wallet-day knew about, which is
  // usually none: the row is created on app open by a round-less caller, and
  // the (date, wallet) upsert below is onConflictDoNothing, so a later
  // round-scoped check never fills it in. NEVER filter a per-round report on
  // this column — bound on created_at against the round's window instead
  // (see pages/api/admin/operational/farm-monitor.ts).
  roundId: integer('round_id'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  dateWalletUnique: unique('reward_gate_claims_date_wallet_unique').on(table.date, table.wallet),
  fidDateIdx: index('reward_gate_claims_fid_date_idx').on(table.fid, table.date),
}));

export type RewardGateClaimRow = typeof rewardGateClaims.$inferSelect;

/**
 * Word Rewards Table
 * Milestone 14: Unified audit trail for all $WORD token events
 * Guess Log Checkpoints
 *
 * Mirrors what has been committed to the GuessLog contract, so proofs can be
 * rebuilt without replaying chain history. `fromGuessId`/`toGuessId` pin the
 * exact rows a checkpoint covered: proofs are regenerated from that range
 * rather than from whatever is in `guesses` at the time of asking, so a later
 * insert cannot change a historical proof.
 */
export const guessLogCheckpoints = pgTable('guess_log_checkpoints', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  checkpointId: integer('checkpoint_id').notNull(), // index within the round; matches onchain
  fromIndex: integer('from_index').notNull(), // inclusive, 1-based guess_index_in_round
  toIndex: integer('to_index').notNull(), // inclusive
  fromGuessId: integer('from_guess_id').notNull(),
  toGuessId: integer('to_guess_id').notNull(),
  root: varchar('root', { length: 66 }).notNull(),
  txHash: varchar('tx_hash', { length: 66 }),
  postedAt: timestamp('posted_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundCheckpointUnique: unique('guess_log_checkpoints_round_checkpoint_unique').on(
    table.roundId,
    table.checkpointId
  ),
  roundIdx: index('guess_log_checkpoints_round_idx').on(table.roundId),
}));

export type GuessLogCheckpointRow = typeof guessLogCheckpoints.$inferSelect;

/**
 * Tracks bonus word rewards, burn events, top-10 rewards, and staking
 */
export const wordRewards = pgTable('word_rewards', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').references(() => rounds.id),
  fid: integer('fid'), // FK to users.fid — NULL for burn events (tokens destroyed, not awarded)
  rewardType: varchar('reward_type', { length: 30 }).notNull(), // 'bonus_word' | 'burn' | 'top10' | 'staking'
  amount: varchar('amount', { length: 78 }).notNull(), // Token amount in wei
  word: varchar('word', { length: 10 }), // NULL for top10/staking
  txHash: varchar('tx_hash', { length: 66 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  roundIdx: index('word_rewards_round_idx').on(table.roundId),
  fidIdx: index('word_rewards_fid_idx').on(table.fid),
  rewardTypeIdx: index('word_rewards_reward_type_idx').on(table.rewardType),
  createdAtIdx: index('word_rewards_created_at_idx').on(table.createdAt),
}));

export type WordRewardRow = typeof wordRewards.$inferSelect;
export type WordRewardInsert = typeof wordRewards.$inferInsert;

/**
 * Airdrop Wallets Table
 * Tracks CLANKTON→$WORD migration: imported holder data + cached balance lookups
 */
export const airdropWallets = pgTable('airdrop_wallets', {
  id: serial('id').primaryKey(),
  walletAddress: varchar('wallet_address', { length: 42 }).notNull().unique(),
  snapshotToken: varchar('snapshot_token', { length: 20 }).notNull().default('CLANKTON'),
  snapshotBalance: numeric('snapshot_balance', { precision: 30, scale: 0 }).notNull(),
  snapshotDate: varchar('snapshot_date', { length: 20 }),
  currentWordBalance: numeric('current_word_balance', { precision: 30, scale: 2 }),
  airdropNeeded: numeric('airdrop_needed', { precision: 30, scale: 2 }),
  balanceLastCheckedAt: timestamp('balance_last_checked_at'),
  balanceCheckError: varchar('balance_check_error', { length: 500 }),
  farcasterHandle: varchar('farcaster_handle', { length: 100 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
}, (table) => ({
  walletIdx: index('airdrop_wallets_wallet_idx').on(table.walletAddress),
}));

export type AirdropWalletRow = typeof airdropWallets.$inferSelect;
export type AirdropWalletInsert = typeof airdropWallets.$inferInsert;

/**
 * Airdrop Distributions Table
 * Audit trail for "mark as sent" — records when airdrop was distributed
 */
export const airdropDistributions = pgTable('airdrop_distributions', {
  id: serial('id').primaryKey(),
  airdropWalletId: integer('airdrop_wallet_id').notNull().references(() => airdropWallets.id),
  amountSent: numeric('amount_sent', { precision: 30, scale: 2 }).notNull(),
  markedByFid: integer('marked_by_fid').notNull(),
  txHash: varchar('tx_hash', { length: 66 }),
  note: varchar('note', { length: 500 }),
  sentAt: timestamp('sent_at').defaultNow().notNull(),
}, (table) => ({
  walletIdx: index('airdrop_distributions_wallet_idx').on(table.airdropWalletId),
}));

export type AirdropDistributionRow = typeof airdropDistributions.$inferSelect;
export type AirdropDistributionInsert = typeof airdropDistributions.$inferInsert;

/**
 * Superguess Session Status Types
 * Milestone 15: Superguess mechanic
 */
export type SuperguessStatus = 'active' | 'won' | 'exhausted' | 'expired' | 'cancelled';

/**
 * Superguess Sessions Table
 * Milestone 15: High-stakes late-game mechanic
 * After guess #850, a player pays $WORD for an exclusive 25-guess, 10-minute window
 */
export const superguessSessions = pgTable('superguess_sessions', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  fid: integer('fid').notNull(),
  tier: varchar('tier', { length: 20 }).notNull(), // 'tier_1' | 'tier_2' | 'tier_3' | 'tier_4'
  // What the session was paid in. Superguess moved to ETH: players earn $WORD
  // by playing and spend ETH to buy, so a first-time player does not have to
  // acquire the reward token before they can use it.
  currency: varchar('currency', { length: 8 }).default('word').notNull(), // 'word' (legacy) | 'eth'
  ethAmountPaid: varchar('eth_amount_paid', { length: 78 }), // wei, when currency = 'eth'
  // The payment this session was granted for. Unique together so one payment
  // grants exactly one session — the absence of this was the replay hole,
  // where any historical $WORD transfer of the right size bought a session.
  txHash: varchar('tx_hash', { length: 66 }),
  logIndex: integer('log_index'),
  wordAmountPaid: varchar('word_amount_paid', { length: 78 }), // $WORD in wei (legacy purchases)
  usdEquivalent: decimal('usd_equivalent', { precision: 10, scale: 2 }).notNull(),
  burnedAmount: varchar('burned_amount', { length: 78 }).notNull(), // 50% burned
  stakingAmount: varchar('staking_amount', { length: 78 }).notNull(), // 50% to staking
  burnTxHash: varchar('burn_tx_hash', { length: 66 }),
  stakingTxHash: varchar('staking_tx_hash', { length: 66 }),
  status: varchar('status', { length: 20 }).notNull().default('active').$type<SuperguessStatus>(),
  guessesUsed: integer('guesses_used').notNull().default(0),
  guessesAllowed: integer('guesses_allowed').notNull().default(25),
  startedAt: timestamp('started_at').notNull().defaultNow(),
  expiresAt: timestamp('expires_at').notNull(),
  completedAt: timestamp('completed_at'),
  cooldownEndsAt: timestamp('cooldown_ends_at'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  roundIdx: index('superguess_sessions_round_idx').on(table.roundId),
  fidIdx: index('superguess_sessions_fid_idx').on(table.fid),
  statusIdx: index('superguess_sessions_status_idx').on(table.status),
  // One session per payment. Legacy rows carry NULLs here and Postgres treats
  // NULLs as distinct, so this constrains new ETH purchases without touching
  // what came before.
  paymentUnique: unique('superguess_sessions_payment_unique').on(table.txHash, table.logIndex),
  // Partial unique index: only one active session per round
  // Note: Drizzle doesn't support WHERE clauses on unique indexes natively,
  // so the actual partial unique index is created in the SQL migration
}));

export type SuperguessSessionRow = typeof superguessSessions.$inferSelect;
export type SuperguessSessionInsert = typeof superguessSessions.$inferInsert;


/**
 * Treasury ETH -> $WORD batch conversions (migration 0022).
 *
 * The operation the $WORD economy depends on, and previously untracked.
 * Without a record there is no way to reconcile player ETH taken against
 * $WORD credited to the pool — the invariant that reveals whether the
 * pre-funded tranche is draining faster than revenue replaces it.
 */
export const wordConversions = pgTable('word_conversions', {
  id: serial('id').primaryKey(),
  ethAmountWei: numeric('eth_amount_wei', { precision: 78, scale: 0 }).notNull(),
  wordAmountWei: numeric('word_amount_wei', { precision: 78, scale: 0 }).notNull(),
  ethUsdPrice: decimal('eth_usd_price', { precision: 20, scale: 8 }),
  wordUsdPriceE18: numeric('word_usd_price_e18', { precision: 78, scale: 0 }),
  swapTxHash: varchar('swap_tx_hash', { length: 66 }),
  fundTxHash: varchar('fund_tx_hash', { length: 66 }),
  initiatedByFid: integer('initiated_by_fid').notNull(),
  note: varchar('note', { length: 500 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => ({
  createdAtIdx: index('word_conversions_created_at_idx').on(table.createdAt),
}));

export type WordConversionRow = typeof wordConversions.$inferSelect;
export type WordConversionInsert = typeof wordConversions.$inferInsert;

/**
 * $WORD credited to a round's prize pool from player purchases (migration 0027).
 *
 * Guess packs and Superguesses are paid in ETH, which goes to the treasury —
 * so nothing reaches the prize pool by itself. 80% of each purchase is credited
 * here in $WORD at the price in force when it was bought, and the remaining 20%
 * is creator revenue, mirroring the split the ETH economy ran inside
 * JackpotManagerV3.
 *
 * WHY A LEDGER RATHER THAN A RUNNING TOTAL. Credits accumulate in the database
 * and reach WordJackpot in a single topUpWordPoolOnChain() before the round
 * resolves, so no player waits on a transaction to buy a pack. That makes
 * "which credits have reached the contract" a real question, and resolveRound
 * validates its payout sum against the contract's currentPool — so an unflushed
 * credit means resolution reverts with a winner already found. The rows carry
 * their own flush state so that condition is checkable before payout rather
 * than discovered during it.
 *
 * Each row also records the price it used. A credit is a conversion at a moment
 * in time, and without the rate it was struck at there is no way to audit
 * whether the treasury's later ETH->$WORD buyback kept pace.
 */
export const wordPoolCredits = pgTable('word_pool_credits', {
  id: serial('id').primaryKey(),
  roundId: integer('round_id').notNull().references(() => rounds.id),
  /** 'pack' | 'superguess' */
  source: varchar('source', { length: 16 }).notNull(),
  /**
   * Identifies the payment this credit came from, as `txHash:logIndex`.
   * Unique with `source`, so a retried webhook or a double-submitted purchase
   * credits the pool exactly once.
   */
  sourceRef: varchar('source_ref', { length: 128 }).notNull(),
  ethAmountWei: numeric('eth_amount_wei', { precision: 78, scale: 0 }).notNull(),
  /** The 80% share, in $WORD wei. */
  wordAmountWei: numeric('word_amount_wei', { precision: 78, scale: 0 }).notNull(),
  /** USD-per-$WORD, 1e18-scaled, at credit time. */
  priceE18: numeric('price_e18', { precision: 78, scale: 0 }).notNull(),
  /**
   * 'contract' when WordJackpot's own price was used, 'round_seed' when it was
   * unavailable and the round's seed snapshot stood in. The purchase is already
   * paid by this point, so a missing price must never reject the credit — but
   * it must be visible afterwards.
   */
  priceSource: varchar('price_source', { length: 16 }).notNull(),
  ethUsdPrice: decimal('eth_usd_price', { precision: 20, scale: 8 }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  flushedAt: timestamp('flushed_at'),
  flushTxHash: varchar('flush_tx_hash', { length: 66 }),
}, (table) => ({
  paymentUnique: unique('word_pool_credits_source_unique').on(table.source, table.sourceRef),
  roundIdx: index('word_pool_credits_round_idx').on(table.roundId),
  // Drives the unflushed-total check on the resolve path.
  unflushedIdx: index('word_pool_credits_unflushed_idx').on(table.roundId, table.flushedAt),
}));

export type WordPoolCreditRow = typeof wordPoolCredits.$inferSelect;
export type WordPoolCreditInsert = typeof wordPoolCredits.$inferInsert;
