/**
 * Lexigotchi, starl3xx’s other word game: the facts the “Lexigotchi is live”
 * popup and /api/onboarding/status share, so they have one clock.
 */

/** The game itself. Also the `homeUrl` in lexigotchi.fun’s Farcaster manifest. */
export const LEXIGOTCHI_PLAY_URL = 'https://lexigotchi.fun/play';

/**
 * When the popup stops being news. Lexigotchi opened on Base on December 22,
 * 2026 (CST); after January 31, 2027 a returning player is no longer told.
 */
export const LEXIGOTCHI_LIVE_NEWS_ENDS_MS = Date.parse('2027-02-01T00:00:00Z');

/** Whether the “Lexigotchi is live” popup is still offered. */
export function isLexigotchiLiveNewsOpen(now: number = Date.now()): boolean {
  return now < LEXIGOTCHI_LIVE_NEWS_ENDS_MS;
}
