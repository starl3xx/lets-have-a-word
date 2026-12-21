/**
 * Operational Controls Module
 * Milestone 9.5: Kill Switch and Dead Day support
 *
 * Provides centralized operational state management via Redis:
 * - Kill Switch: Immediate halt of all gameplay + refunds
 * - Dead Day: Finish current round, then pause between rounds
 */

import * as Sentry from '@sentry/nextjs';
import { getRedisClient, CACHE_PREFIX, cacheDel, CacheKeys } from './redis';
import { db } from '../db';
import { rounds, operationalEvents, type OperationalEventType } from '../db/schema';
import { eq, isNull, desc } from 'drizzle-orm';
import type { ContractTransactionResponse } from 'ethers';

// ============================================================
// Types
// ============================================================

/**
 * Game operational status
 */
export type GameOperationalStatus =
  | 'NORMAL'                    // Normal gameplay
  | 'KILL_SWITCH_ACTIVE'        // Kill switch enabled, gameplay halted
  | 'PAUSED_BETWEEN_ROUNDS'     // Dead day: last round finished, waiting to resume
  | 'DEAD_DAY_ACTIVE';          // Dead day enabled, current round still active

/**
 * Kill switch state
 */
export interface KillSwitchState {
  enabled: boolean;
  activatedAt?: string;       // ISO timestamp
  reason?: string;
  roundId?: number;           // Round that was cancelled
  activatedBy?: number;       // Admin FID
}

/**
 * Dead day state
 */
export interface DeadDayState {
  enabled: boolean;
  activatedAt?: string;       // ISO timestamp
  reason?: string;
  reopenAt?: string;          // ISO timestamp for scheduled reopen
  appliesAfterRoundId?: number;  // For audit clarity
  activatedBy?: number;       // Admin FID
}

/**
 * Full operational state
 */
export interface OperationalState {
  status: GameOperationalStatus;
  killSwitch: KillSwitchState;
  deadDay: DeadDayState;
  activeRoundId?: number;
}

// ============================================================
// Redis Keys
// ============================================================

const REDIS_KEYS = {
  // Kill switch
  killSwitchEnabled: `${CACHE_PREFIX}ops:kill_switch:enabled`,
  killSwitchActivatedAt: `${CACHE_PREFIX}ops:kill_switch:activated_at`,
  killSwitchReason: `${CACHE_PREFIX}ops:kill_switch:reason`,
  killSwitchRoundId: `${CACHE_PREFIX}ops:kill_switch:round_id`,
  killSwitchActivatedBy: `${CACHE_PREFIX}ops:kill_switch:activated_by`,
  killSwitchRefundsRunning: `${CACHE_PREFIX}ops:kill_switch:refunds_running`,

  // Dead day
  deadDayEnabled: `${CACHE_PREFIX}ops:dead_day:enabled`,
  deadDayActivatedAt: `${CACHE_PREFIX}ops:dead_day:activated_at`,
  deadDayReason: `${CACHE_PREFIX}ops:dead_day:reason`,
  deadDayReopenAt: `${CACHE_PREFIX}ops:dead_day:reopen_at`,
  deadDayAppliesAfterRoundId: `${CACHE_PREFIX}ops:dead_day:applies_after_round_id`,
  deadDayActivatedBy: `${CACHE_PREFIX}ops:dead_day:activated_by`,

  // Game status (derived, cached for quick checks)
  gameStatus: `${CACHE_PREFIX}ops:game_status`,

  // Cron tracking
  refundCronLastRun: `${CACHE_PREFIX}ops:refund_cron:last_run`,
  refundCronLastResult: `${CACHE_PREFIX}ops:refund_cron:last_result`,
} as const;

// ============================================================
// Core Functions
// ============================================================

/**
 * A flag set with redis.set(key, 'true') comes back as BOOLEAN true: the
 * Upstash SDK stores the raw bytes and auto-JSON.parses them on read. A
 * string comparison against 'true' therefore never matches, which silently
 * disarmed the kill switch and dead day in production until 2026-08-16.
 * Accept both shapes; never compare a Redis flag to a string directly.
 */
function isFlagOn(value: unknown): boolean {
  return value === true || value === 'true';
}

/**
 * Check if kill switch is enabled
 */
export async function isKillSwitchEnabled(): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    const enabled = await redis.get(REDIS_KEYS.killSwitchEnabled);
    return isFlagOn(enabled);
  } catch (error) {
    console.error('[Ops] Failed to check kill switch:', error);
    return false;
  }
}

/**
 * Check if dead day is enabled
 */
export async function isDeadDayEnabled(): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    const enabled = await redis.get(REDIS_KEYS.deadDayEnabled);
    return isFlagOn(enabled);
  } catch (error) {
    console.error('[Ops] Failed to check dead day:', error);
    return false;
  }
}

/**
 * May a NEW round start? False only when both pause flags were read and both
 * are off. Unlike isKillSwitchEnabled and isDeadDayEnabled, which answer
 * "off" when Redis errors so that a live round keeps playing, this fails
 * CLOSED: a flag nobody can read holds the next round. Dead day can hold the
 * game for days, and the auto-start cron asks every 5 minutes, so a single
 * failed read would otherwise start the round dead day was holding. The cron
 * simply asks again on its next run. With no Redis client at all (local dev,
 * tests) nothing can be paused, so new rounds may start.
 */
export async function isNewRoundCreationPaused(): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    const [killSwitch, deadDay] = await Promise.all([
      redis.get(REDIS_KEYS.killSwitchEnabled),
      redis.get(REDIS_KEYS.deadDayEnabled),
    ]);
    return isFlagOn(killSwitch) || isFlagOn(deadDay);
  } catch (error) {
    console.error('[Ops] Pause flags unreadable; holding new rounds until they can be read:', error);
    return true;
  }
}

/**
 * Get kill switch state
 */
export async function getKillSwitchState(): Promise<KillSwitchState> {
  const redis = getRedisClient();
  if (!redis) {
    return { enabled: false };
  }

  try {
    const [enabled, activatedAt, reason, roundId, activatedBy] = await Promise.all([
      redis.get(REDIS_KEYS.killSwitchEnabled),
      redis.get(REDIS_KEYS.killSwitchActivatedAt),
      redis.get(REDIS_KEYS.killSwitchReason),
      redis.get(REDIS_KEYS.killSwitchRoundId),
      redis.get(REDIS_KEYS.killSwitchActivatedBy),
    ]);

    return {
      enabled: isFlagOn(enabled),
      activatedAt: activatedAt || undefined,
      reason: reason || undefined,
      roundId: roundId ? parseInt(roundId, 10) : undefined,
      activatedBy: activatedBy ? parseInt(activatedBy, 10) : undefined,
    };
  } catch (error) {
    console.error('[Ops] Failed to get kill switch state:', error);
    return { enabled: false };
  }
}

/**
 * Get dead day state
 */
export async function getDeadDayState(): Promise<DeadDayState> {
  const redis = getRedisClient();
  if (!redis) {
    return { enabled: false };
  }

  try {
    const [enabled, activatedAt, reason, reopenAt, appliesAfterRoundId, activatedBy] = await Promise.all([
      redis.get(REDIS_KEYS.deadDayEnabled),
      redis.get(REDIS_KEYS.deadDayActivatedAt),
      redis.get(REDIS_KEYS.deadDayReason),
      redis.get(REDIS_KEYS.deadDayReopenAt),
      redis.get(REDIS_KEYS.deadDayAppliesAfterRoundId),
      redis.get(REDIS_KEYS.deadDayActivatedBy),
    ]);

    return {
      enabled: isFlagOn(enabled),
      activatedAt: activatedAt || undefined,
      reason: reason || undefined,
      reopenAt: reopenAt || undefined,
      appliesAfterRoundId: appliesAfterRoundId ? parseInt(appliesAfterRoundId, 10) : undefined,
      activatedBy: activatedBy ? parseInt(activatedBy, 10) : undefined,
    };
  } catch (error) {
    console.error('[Ops] Failed to get dead day state:', error);
    return { enabled: false };
  }
}

/**
 * Get the current game operational status
 */
export async function getGameOperationalStatus(): Promise<GameOperationalStatus> {
  const [killSwitchEnabled, deadDayEnabled] = await Promise.all([
    isKillSwitchEnabled(),
    isDeadDayEnabled(),
  ]);

  if (killSwitchEnabled) {
    return 'KILL_SWITCH_ACTIVE';
  }

  if (deadDayEnabled) {
    // Check if we're in a round or between rounds
    const activeRound = await getActiveRoundId();
    if (activeRound) {
      return 'DEAD_DAY_ACTIVE';
    } else {
      return 'PAUSED_BETWEEN_ROUNDS';
    }
  }

  return 'NORMAL';
}

/**
 * Get full operational state
 */
export async function getOperationalState(): Promise<OperationalState> {
  const [killSwitch, deadDay, status, activeRoundId] = await Promise.all([
    getKillSwitchState(),
    getDeadDayState(),
    getGameOperationalStatus(),
    getActiveRoundId(),
  ]);

  return {
    status,
    killSwitch,
    deadDay,
    activeRoundId: activeRoundId || undefined,
  };
}

// ============================================================
// Releasing a $WORD round WordJackpot is still holding
// ============================================================

/**
 * Send WordJackpot.resolveRound(roundId, [], [], pool), guarded.
 *
 * No recipients: the whole pool becomes carry for the next round. The
 * contract's `total != pool` check passes because the carry alone equals the
 * pool, `activeRoundId` goes back to 0 and the id is free again. Nobody is
 * paid from here — the callers' guards are what keep the pool from being owed
 * to anyone, and a cancelled round's players are refunded in ETH through the
 * refund path, which this pool is not.
 *
 * The re-read lives immediately before the send, on purpose: any diagnosis
 * that reached this point is a few hundred milliseconds old, and clearing a
 * round that has meanwhile been resolved properly would burn the NEXT round's
 * pool. Shared with the recovery endpoint
 * (pages/api/admin/operational/recover-stuck-round.ts) so the two doors into
 * this transaction cannot disagree about when it is safe to send.
 *
 * Returns the broadcast transaction rather than a receipt. Whether waiting for
 * it is affordable is the caller's decision, not this function's.
 *
 * NOT reusable through resolveWordRoundOnChain: that helper runs
 * validateWordPayouts, which rejects an empty recipient array outright — the
 * exact array this release needs.
 */
export async function releaseHeldWordRound(
  roundId: number
): Promise<
  | { ok: true; tx: ContractTransactionResponse; poolWei: bigint }
  | { ok: false; activeRoundIdNow: number; reason: string }
> {
  const { getWordJackpotReadOnly, getWordRound, getWordJackpotWithOperator, formatWordAmount } =
    await import('./word-jackpot-contract');
  const { sendWithBuilderCode } = await import('./builder-code');

  const jackpot = getWordJackpotReadOnly();
  const [activeRoundIdRaw, poolWei, onchainRound] = await Promise.all([
    jackpot.activeRoundId() as Promise<bigint>,
    jackpot.pool() as Promise<bigint>,
    getWordRound(roundId),
  ]);

  const activeRoundIdNow = Number(activeRoundIdRaw);
  if (activeRoundIdNow !== roundId || !onchainRound.active) {
    return {
      ok: false,
      activeRoundIdNow,
      reason:
        `WordJackpot is not holding round ${roundId} — its active round is ` +
        `${activeRoundIdNow === 0 ? 'none' : activeRoundIdNow}` +
        `${activeRoundIdNow === roundId ? ' and that round is already inactive' : ''}. ` +
        `Nothing was sent.`,
    };
  }

  console.log(
    `[Ops] Releasing onchain round ${roundId} — pool ${formatWordAmount(poolWei)} $WORD ` +
      `returns as carry for the next round`
  );

  const contract = getWordJackpotWithOperator();
  const tx = await sendWithBuilderCode(contract, 'resolveRound', [roundId, [], [], poolWei]);
  return { ok: true, tx, poolWei };
}

/** What enableKillSwitch did about the onchain round, for the log and Sentry. */
export interface KillSwitchRelease {
  /** False when the round was not a $WORD round, or the economy is not configured. */
  attempted: boolean;
  /** True once the transaction is broadcast. It is NOT waited for — see below. */
  broadcast: boolean;
  /**
   * WordJackpot was not holding this id when asked, so there is nothing to
   * release and nothing to alert about. Distinguished from a real failure
   * because only a real failure leaves the next round blocked.
   */
  nothingHeld?: boolean;
  txHash?: string;
  reason?: string;
}

/**
 * How long enableKillSwitch will spend on the chain before giving up.
 *
 * The kill-switch endpoint creates every refund record AFTER enableKillSwitch
 * returns, so an unresponsive RPC here would cost the refunds their run. Three
 * reads and a broadcast are ~1.5s on a healthy Base RPC; this is the ceiling,
 * not the expectation.
 */
const KILL_SWITCH_RELEASE_TIMEOUT_MS = 6_000;

/**
 * Hand a just-cancelled $WORD round back to WordJackpot.
 *
 * PREVENTION for the wedge that recover-stuck-round.ts exists to dig out of.
 * The kill switch used to set the row to 'cancelled' and make no onchain call
 * at all, so WordJackpot kept holding the round id and every later start
 * failed its "still active onchain" preflight — pulling the kill switch on
 * round 35 bricked round 36 until an operator ran the recovery arm by hand.
 *
 * Four properties, because the kill switch is an emergency control that has to
 * keep working when the chain does not:
 *
 *   1. It runs LAST. Every Redis flag and the 'cancelled' row are already
 *      committed before this is called, so gameplay is stopped no matter what
 *      happens in here.
 *   2. It never throws. Every failure returns a reason instead.
 *   3. It is time-boxed, and it does NOT wait for the receipt. The budget
 *      belongs to the refund records that the endpoint creates next.
 *   4. Failing leaves EXACTLY the state that exists today, which
 *      recover-stuck-round.ts already handles. The failure mode is the old
 *      behaviour, not a new one.
 *
 * The cost of (3) is that a broadcast this did not see confirmed cannot be
 * distinguished from one that never landed, so both the log line and the
 * Sentry event say to check the transaction before sending a second
 * resolveRound from the recovery arm.
 */
async function releaseCancelledWordRound(
  roundId: number,
  adminFid: number
): Promise<KillSwitchRelease> {
  try {
    // The currency discriminator decides whether there is anything onchain to
    // release at all: an ETH-era round is JackpotManager's, and the kill
    // switch has never touched that contract either. Read with the pool and
    // the price snapshot beside it — a field list that drops prize_currency
    // reads as an ETH round and silently skips this.
    const [row] = await db
      .select({
        id: rounds.id,
        prizeCurrency: rounds.prizeCurrency,
        prizePoolWord: rounds.prizePoolWord,
        seedPriceE18: rounds.seedPriceE18,
      })
      .from(rounds)
      .where(eq(rounds.id, roundId))
      .limit(1);

    if (row?.prizeCurrency !== 'word') {
      return { attempted: false, broadcast: false, reason: 'Not a $WORD round' };
    }

    const { isWordEconomyConfigured } = await import('./word-jackpot-contract');
    if (!isWordEconomyConfigured()) {
      return { attempted: false, broadcast: false, reason: 'WordJackpot is not configured' };
    }

    const timedOut: KillSwitchRelease = {
      attempted: true,
      broadcast: false,
      reason:
        `The release did not finish within ${KILL_SWITCH_RELEASE_TIMEOUT_MS}ms. It may still be ` +
        `in flight — check WordJackpot's activeRoundId before sending another resolveRound ` +
        `through /api/admin/operational/recover-stuck-round.`,
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = releaseHeldWordRound(roundId).then(
      (result): KillSwitchRelease =>
        result.ok
          ? { attempted: true, broadcast: true, txHash: result.tx.hash }
          : {
              attempted: true,
              broadcast: false,
              // Holding a different id (or none) means the contract never had
              // this round, or already let it go. Nothing is blocked, so this
              // must not page anyone.
              nothingHeld: result.activeRoundIdNow !== roundId,
              reason: result.reason,
            },
      (error): KillSwitchRelease => ({
        attempted: true,
        broadcast: false,
        reason: error instanceof Error ? error.message : String(error),
      })
    );

    const outcome = await Promise.race([
      attempt.finally(() => clearTimeout(timer)),
      new Promise<KillSwitchRelease>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), KILL_SWITCH_RELEASE_TIMEOUT_MS);
      }),
    ]);

    if (outcome.broadcast) {
      console.log(
        `[Ops] Kill switch released onchain round ${roundId} — tx ${outcome.txHash} (broadcast, ` +
          `not waited for). The seed returns as carry for the next round.`
      );
      Sentry.captureMessage('Kill switch released the onchain round', {
        level: 'warning',
        tags: { type: 'operational', action: 'kill_switch_onchain_release' },
        extra: { roundId, adminFid, txHash: outcome.txHash },
      });
    } else if (outcome.nothingHeld) {
      console.log(
        `[Ops] Kill switch had no onchain round to release for round ${roundId}: ${outcome.reason}`
      );
    } else if (outcome.attempted) {
      console.error(
        `[Ops] ⚠️ Kill switch could NOT release onchain round ${roundId}: ${outcome.reason} ` +
          `WordJackpot may still be holding the id, which blocks the next round start. Clear it ` +
          `with POST /api/admin/operational/recover-stuck-round ` +
          `{ roundId: ${roundId}, confirm: 'CLEAR_ONCHAIN_ROUND_${roundId}' }.`
      );
      Sentry.captureMessage('Kill switch could not release the onchain round', {
        level: 'warning',
        tags: { type: 'operational', action: 'kill_switch_onchain_release_failed' },
        extra: { roundId, adminFid, reason: outcome.reason },
      });
    }

    return outcome;
  } catch (error) {
    // Property 2. Nothing in here may turn a successful kill switch into a
    // failed one.
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[Ops] ⚠️ Onchain release after kill switch threw for round ${roundId}: ${reason}`);
    Sentry.captureException(error, {
      tags: { type: 'operational', action: 'kill_switch_onchain_release_failed' },
      extra: { roundId, adminFid },
    });
    return { attempted: true, broadcast: false, reason };
  }
}

// ============================================================
// Kill Switch Actions
// ============================================================

/**
 * Enable kill switch
 * - Sets Redis flags
 * - Updates round status to 'cancelled'
 * - Logs operational event
 * - Hands the round back to WordJackpot ($WORD rounds), so cancelling one
 *   round does not block the next one from ever starting
 */
export async function enableKillSwitch(params: {
  adminFid: number;
  reason: string;
}): Promise<{
  success: boolean;
  roundId?: number;
  error?: string;
  /**
   * What happened to the round onchain. Never a reason to report the kill
   * switch itself as failed: the game is already stopped by the time this is
   * decided, and a round left held is the state recover-stuck-round.ts exists
   * for.
   */
  onchainRelease?: KillSwitchRelease;
}> {
  const redis = getRedisClient();
  if (!redis) {
    return { success: false, error: 'Redis not available' };
  }

  try {
    // Check if already enabled
    const alreadyEnabled = await isKillSwitchEnabled();
    if (alreadyEnabled) {
      return { success: false, error: 'Kill switch is already enabled' };
    }

    // Get the current active round
    const activeRoundId = await getActiveRoundId();
    if (!activeRoundId) {
      return { success: false, error: 'No active round to cancel' };
    }

    const now = new Date().toISOString();

    // Set Redis flags atomically
    await Promise.all([
      redis.set(REDIS_KEYS.killSwitchEnabled, 'true'),
      redis.set(REDIS_KEYS.killSwitchActivatedAt, now),
      redis.set(REDIS_KEYS.killSwitchReason, params.reason),
      redis.set(REDIS_KEYS.killSwitchRoundId, activeRoundId.toString()),
      redis.set(REDIS_KEYS.killSwitchActivatedBy, params.adminFid.toString()),
      redis.set(REDIS_KEYS.gameStatus, 'KILL_SWITCH_ACTIVE'),
    ]);

    // Update round status in database
    await db.update(rounds)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledReason: params.reason,
        cancelledBy: params.adminFid,
      })
      .where(eq(rounds.id, activeRoundId));

    // The cancel just changed which round is "active"; drop the cached id
    // so the public endpoints stop serving the cancelled round within a
    // request instead of a TTL.
    await cacheDel(CacheKeys.activeRoundId()).catch(() => {});

    // Log operational event
    await logOperationalEvent({
      eventType: 'kill_switch_enabled',
      roundId: activeRoundId,
      triggeredBy: params.adminFid,
      reason: params.reason,
    });

    // Report to Sentry
    Sentry.captureMessage('Kill switch enabled', {
      level: 'warning',
      tags: { type: 'operational', action: 'kill_switch_enabled' },
      extra: {
        roundId: activeRoundId,
        adminFid: params.adminFid,
        reason: params.reason,
      },
    });

    // Milestone 15: Cancel any active Superguess session for this round
    try {
      const { forceCancel } = await import('./superguess');
      const cancelled = await forceCancel(activeRoundId);
      if (cancelled) {
        console.log(`[Ops] Superguess session force-cancelled as part of kill switch`);
      }
    } catch (sgErr) {
      console.error('[Ops] Failed to cancel Superguess during kill switch:', sgErr);
    }

    // LAST, and only now: every flag and every row above is already committed,
    // so gameplay is stopped whatever the chain does from here. This hands a
    // $WORD round's id back to WordJackpot — without it, cancelling round N
    // leaves the contract holding N and blocks round N+1 from ever starting.
    // It cannot throw, and it cannot report failure as failure of the kill
    // switch itself.
    const onchainRelease = await releaseCancelledWordRound(activeRoundId, params.adminFid);

    console.log(`[Ops] Kill switch ENABLED by FID ${params.adminFid} for round ${activeRoundId}: ${params.reason}`);

    return { success: true, roundId: activeRoundId, onchainRelease };
  } catch (error) {
    console.error('[Ops] Failed to enable kill switch:', error);
    Sentry.captureException(error, {
      tags: { type: 'operational', action: 'kill_switch_enable_failed' },
    });
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Disable kill switch
 * - Clears Redis flags
 * - Does NOT create a new round (must be done separately)
 */
export async function disableKillSwitch(params: {
  adminFid: number;
}): Promise<{ success: boolean; error?: string }> {
  const redis = getRedisClient();
  if (!redis) {
    return { success: false, error: 'Redis not available' };
  }

  try {
    const state = await getKillSwitchState();
    if (!state.enabled) {
      return { success: false, error: 'Kill switch is not enabled' };
    }

    // Clear Redis flags
    await Promise.all([
      redis.del(REDIS_KEYS.killSwitchEnabled),
      redis.del(REDIS_KEYS.killSwitchActivatedAt),
      redis.del(REDIS_KEYS.killSwitchReason),
      redis.del(REDIS_KEYS.killSwitchRoundId),
      redis.del(REDIS_KEYS.killSwitchActivatedBy),
      redis.del(REDIS_KEYS.killSwitchRefundsRunning),
      redis.set(REDIS_KEYS.gameStatus, 'NORMAL'),
    ]);

    // Log operational event
    await logOperationalEvent({
      eventType: 'kill_switch_disabled',
      roundId: state.roundId,
      triggeredBy: params.adminFid,
      reason: 'Kill switch disabled by admin',
    });

    // Report to Sentry
    Sentry.captureMessage('Kill switch disabled', {
      level: 'info',
      tags: { type: 'operational', action: 'kill_switch_disabled' },
      extra: {
        roundId: state.roundId,
        adminFid: params.adminFid,
      },
    });

    console.log(`[Ops] Kill switch DISABLED by FID ${params.adminFid}`);

    return { success: true };
  } catch (error) {
    console.error('[Ops] Failed to disable kill switch:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

// ============================================================
// Dead Day Actions
// ============================================================

/**
 * Enable dead day mode
 * - Current round continues normally
 * - No new round will be created after resolution
 */
export async function enableDeadDay(params: {
  adminFid: number;
  reason: string;
  reopenAt?: string;  // ISO timestamp for scheduled reopen
}): Promise<{ success: boolean; error?: string }> {
  const redis = getRedisClient();
  if (!redis) {
    return { success: false, error: 'Redis not available' };
  }

  try {
    // Check if kill switch is active (takes precedence)
    if (await isKillSwitchEnabled()) {
      return { success: false, error: 'Cannot enable dead day while kill switch is active' };
    }

    // Check if already enabled
    if (await isDeadDayEnabled()) {
      return { success: false, error: 'Dead day is already enabled' };
    }

    const activeRoundId = await getActiveRoundId();
    const now = new Date().toISOString();

    // Set Redis flags
    const promises: Promise<unknown>[] = [
      redis.set(REDIS_KEYS.deadDayEnabled, 'true'),
      redis.set(REDIS_KEYS.deadDayActivatedAt, now),
      redis.set(REDIS_KEYS.deadDayReason, params.reason),
      redis.set(REDIS_KEYS.deadDayActivatedBy, params.adminFid.toString()),
    ];

    if (activeRoundId) {
      promises.push(redis.set(REDIS_KEYS.deadDayAppliesAfterRoundId, activeRoundId.toString()));
    }

    if (params.reopenAt) {
      promises.push(redis.set(REDIS_KEYS.deadDayReopenAt, params.reopenAt));
    }

    await Promise.all(promises);

    // Log operational event
    await logOperationalEvent({
      eventType: 'dead_day_enabled',
      roundId: activeRoundId || undefined,
      triggeredBy: params.adminFid,
      reason: params.reason,
      metadata: {
        reopenAt: params.reopenAt,
        appliesAfterRoundId: activeRoundId,
      },
    });

    // Report to Sentry
    Sentry.captureMessage('Dead day enabled', {
      level: 'info',
      tags: { type: 'operational', action: 'dead_day_enabled' },
      extra: {
        adminFid: params.adminFid,
        reason: params.reason,
        reopenAt: params.reopenAt,
        appliesAfterRoundId: activeRoundId,
      },
    });

    console.log(`[Ops] Dead day ENABLED by FID ${params.adminFid}: ${params.reason}`);

    return { success: true };
  } catch (error) {
    console.error('[Ops] Failed to enable dead day:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Disable dead day mode
 */
export async function disableDeadDay(params: {
  adminFid: number;
}): Promise<{ success: boolean; error?: string }> {
  const redis = getRedisClient();
  if (!redis) {
    return { success: false, error: 'Redis not available' };
  }

  try {
    if (!(await isDeadDayEnabled())) {
      return { success: false, error: 'Dead day is not enabled' };
    }

    const state = await getDeadDayState();

    // Clear Redis flags
    await Promise.all([
      redis.del(REDIS_KEYS.deadDayEnabled),
      redis.del(REDIS_KEYS.deadDayActivatedAt),
      redis.del(REDIS_KEYS.deadDayReason),
      redis.del(REDIS_KEYS.deadDayReopenAt),
      redis.del(REDIS_KEYS.deadDayAppliesAfterRoundId),
      redis.del(REDIS_KEYS.deadDayActivatedBy),
    ]);

    // Log operational event
    await logOperationalEvent({
      eventType: 'dead_day_disabled',
      roundId: state.appliesAfterRoundId,
      triggeredBy: params.adminFid,
      reason: 'Dead day disabled by admin',
    });

    // Report to Sentry
    Sentry.captureMessage('Dead day disabled', {
      level: 'info',
      tags: { type: 'operational', action: 'dead_day_disabled' },
      extra: {
        adminFid: params.adminFid,
      },
    });

    console.log(`[Ops] Dead day DISABLED by FID ${params.adminFid}`);

    return { success: true };
  } catch (error) {
    console.error('[Ops] Failed to disable dead day:', error);
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Check if dead day has a scheduled reopen time that has passed
 */
export async function checkDeadDayScheduledReopen(): Promise<boolean> {
  const state = await getDeadDayState();

  if (!state.enabled || !state.reopenAt) {
    return false;
  }

  const reopenTime = new Date(state.reopenAt);
  const now = new Date();

  return now >= reopenTime;
}

// ============================================================
// Helpers
// ============================================================

/**
 * Get the current active round ID (if any)
 */
async function getActiveRoundId(): Promise<number | null> {
  try {
    const [activeRound] = await db
      .select({ id: rounds.id })
      .from(rounds)
      .where(eq(rounds.status, 'active'))
      .orderBy(desc(rounds.startedAt))
      .limit(1);

    return activeRound?.id || null;
  } catch (error) {
    console.error('[Ops] Failed to get active round:', error);
    return null;
  }
}

/**
 * Log an operational event
 */
async function logOperationalEvent(params: {
  eventType: OperationalEventType;
  roundId?: number;
  triggeredBy: number;
  reason?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(operationalEvents).values({
      eventType: params.eventType,
      roundId: params.roundId ?? null,
      triggeredBy: params.triggeredBy,
      reason: params.reason ?? null,
      metadata: params.metadata ?? null,
    });
  } catch (error) {
    console.error('[Ops] Failed to log operational event:', error);
    // Don't throw - logging failure shouldn't block operations
  }
}

/**
 * Acquire a distributed lock for refund processing
 */
export async function acquireRefundLock(): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    // Use SET NX with expiry (5 minutes lock)
    const result = await redis.set(
      REDIS_KEYS.killSwitchRefundsRunning,
      Date.now().toString(),
      { nx: true, ex: 300 }
    );
    return result === 'OK';
  } catch (error) {
    console.error('[Ops] Failed to acquire refund lock:', error);
    return false;
  }
}

/**
 * Release the refund processing lock
 */
export async function releaseRefundLock(): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;

  try {
    await redis.del(REDIS_KEYS.killSwitchRefundsRunning);
  } catch (error) {
    console.error('[Ops] Failed to release refund lock:', error);
  }
}

/**
 * Check if refund processing is currently running
 */
export async function isRefundProcessingRunning(): Promise<boolean> {
  const redis = getRedisClient();
  if (!redis) return false;

  try {
    const running = await redis.get(REDIS_KEYS.killSwitchRefundsRunning);
    return !!running;
  } catch (error) {
    return false;
  }
}

// ============================================================
// Cron Tracking
// ============================================================

/**
 * Record a refund cron run
 */
export async function recordRefundCronRun(result: {
  roundsProcessed: number;
  totalSent: number;
  totalFailed: number;
  durationMs: number;
}): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;

  try {
    const now = new Date().toISOString();
    await Promise.all([
      redis.set(REDIS_KEYS.refundCronLastRun, now),
      redis.set(REDIS_KEYS.refundCronLastResult, JSON.stringify({
        ...result,
        timestamp: now,
      })),
    ]);
  } catch (error) {
    console.error('[Ops] Failed to record refund cron run:', error);
  }
}

/**
 * Get refund cron timing info
 */
export async function getRefundCronTiming(): Promise<{
  lastRun: string | null;
  lastResult: {
    roundsProcessed: number;
    totalSent: number;
    totalFailed: number;
    durationMs: number;
    timestamp: string;
  } | null;
  nextRunEstimate: string;
}> {
  const redis = getRedisClient();

  // Default: cron runs every 5 minutes
  const CRON_INTERVAL_MS = 5 * 60 * 1000;

  // Calculate next run estimate based on 5-minute intervals from the hour
  const now = new Date();
  const minutes = now.getMinutes();
  const nextMinute = Math.ceil(minutes / 5) * 5;
  const nextRun = new Date(now);
  nextRun.setMinutes(nextMinute, 0, 0);
  if (nextRun <= now) {
    nextRun.setMinutes(nextRun.getMinutes() + 5);
  }

  if (!redis) {
    return {
      lastRun: null,
      lastResult: null,
      nextRunEstimate: nextRun.toISOString(),
    };
  }

  try {
    const [lastRun, lastResultStr] = await Promise.all([
      redis.get(REDIS_KEYS.refundCronLastRun),
      redis.get(REDIS_KEYS.refundCronLastResult),
    ]);

    let lastResult = null;
    if (lastResultStr) {
      try {
        lastResult = JSON.parse(lastResultStr as string);
      } catch {
        // Ignore parse errors
      }
    }

    return {
      lastRun: lastRun as string | null,
      lastResult,
      nextRunEstimate: nextRun.toISOString(),
    };
  } catch (error) {
    console.error('[Ops] Failed to get refund cron timing:', error);
    return {
      lastRun: null,
      lastResult: null,
      nextRunEstimate: nextRun.toISOString(),
    };
  }
}

// ============================================================
// Error Codes
// ============================================================

export const OPERATIONAL_ERROR_CODES = {
  GAME_PAUSED_KILL_SWITCH: 'GAME_PAUSED_KILL_SWITCH',
  GAME_PAUSED_BETWEEN_ROUNDS: 'GAME_PAUSED_BETWEEN_ROUNDS',
} as const;

export type OperationalErrorCode = typeof OPERATIONAL_ERROR_CODES[keyof typeof OPERATIONAL_ERROR_CODES];
